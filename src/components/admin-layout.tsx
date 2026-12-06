import { useState, useEffect, useRef, useLayoutEffect, useMemo } from "react";
import { useAuth } from "@/components/auth-provider";
import { useLogout, useGetSettings } from "@workspace/api-client-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch, Link } from "wouter";
import { prefetchRoute, prefetchRoutes } from "@/lib/route-loaders";
import {
  LogOut,
  LayoutDashboard,
  Package,
  Tags,
  Receipt,
  Users,
  UserCircle,
  BarChart3,
  Settings,
  FileText,
  UserCheck,
  RotateCcw,
  Calculator,
  KeyRound,
  Utensils,
  Clock,
  Truck,
  Wallet,
  Coins,
  Building2,
  Palette,
  Cpu,
  ShieldCheck,
  Boxes,
  ShoppingBag,
  ChevronDown,
  ChevronLeft,
  Database,
  DollarSign,
  ClipboardList,
  FileCheck,
  ListTodo,
  AlertTriangle,
  Lock,
  BookOpen,
  HelpCircle,
  Image,
  ShieldAlert,
  MapPin,
  X,
  TrendingUp,
  UserPlus,
  Scale,
  Landmark,
  FileSpreadsheet,
  Calendar,
  Sparkles,
  Warehouse,
  Printer,
  Layers,
  Trash2,
  Link2,
  ExternalLink,
  Plus,
  RefreshCw,
  Plane,
  Globe,
  Ticket,
  Luggage,
  Hotel,
  Compass,
  Bus,
  Search,
  Bell,
  Terminal,
  MessageSquare,
  CreditCard,
  FileCheck2,
  Radio,
  Percent,
  QrCode,
  Menu,
  Copy,
  Check,
  CheckCheck,
  Key,
  Fingerprint,
  LogIn,
  Shield,
  Cloud,
  Server,
  Laptop
} from "lucide-react";
import { cn } from "@/lib/utils";
import { AppIcon } from "./AppLogo";
import { TravelGlobalSearch } from "./travel-global-search";
import { BusinessDayBadge } from "./BusinessDayBadge";
import { isModuleAllowed, isPathAllowedForUser, getDefaultLandingRoute } from "@/lib/permissions";

interface SystemTask {
  name: string;
  href?: string;
  isAction?: "change_password";
  icon: any;
  highlight?: boolean;
}

interface SystemModule {
  id: string;
  title: string;
  icon: any;
  systemKey: string;
  items: SystemTask[];
}

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, login, logout } = useAuth();
  const { data: settings } = useGetSettings();
  const logoutMutation = useLogout();
  const queryClient = useQueryClient();
  const [location, setLocation] = useLocation();
  const sidebarNavRef = useRef<HTMLDivElement>(null);

  const isDeveloper = user?.role === "developer" || user?.username?.toLowerCase() === "developer";
  const role = (user?.role || "admin") as string;
  const hasExplicitModules = Array.isArray(user?.allowed_modules) && user.allowed_modules.length > 0;
  const isAdminOrDev = role === "admin" || role === "developer" || role === "general_manager" || role === "مدير" || role === "مدير عام" || role === "مدير عام الشركة" || user?.username === "admin" || isDeveloper;
  const isBranchWebsiteManager = !isAdminOrDev && [
    "branch_website_manager",
    "مسؤول موقع فرع",
    "مسؤول إدارة موقع فرع",
    "مسؤول إدارة موقع فرع محدد (مقيد بالفرع)",
    "مدير موقع فرع",
  ].includes(role.trim().toLowerCase());
  const isBranchManager = !isAdminOrDev && (
    role.trim().toLowerCase() === "branch_manager" ||
    role.trim() === "مدير فرع" ||
    Boolean((user as any)?.is_branch_manager) ||
    Boolean((user as any)?.managed_branch_ids?.length)
  );
  const isBranchAdminOrManager = !isAdminOrDev && (
    isBranchManager ||
    isBranchWebsiteManager ||
    Boolean((user as any)?.branch_id && (
      role.toLowerCase().includes("branch") ||
      role.toLowerCase().includes("manager") ||
      role.includes("مدير") ||
      isModuleAllowed(user, "sys_admin")
    ))
  );
  const isWebsiteManager = !isAdminOrDev && (role === "website_manager" || role === "مدير الموقع الإلكتروني" || role === "مسؤول إدارة الموقع الإلكتروني فقط" || isBranchWebsiteManager);
  const isCashier = !isAdminOrDev && (role === "cashier" || role === "كاشير");
  const isAccountant = !isAdminOrDev && (role === "accountant" || role === "محاسب");
  const isInventory = !isAdminOrDev && (role === "inventory" || role === "storekeeper" || role === "أمين مخزن");
  const isHr = !isAdminOrDev && (role === "hr" || role === "شؤون موظفين");
  const isSales = !isAdminOrDev && (role === "sales" || role === "موظف مبيعات" || role === "موظف مبيعات وحجوزات سياحية");
  const isGdsSpec = !isAdminOrDev && (role === "gds_spec" || role === "أخصائي أنظمة GDS وإصدار التذاكر");
  const isPurchasing = !isAdminOrDev && (role === "purchasing" || role === "موظف مشتريات" || role === "مسؤول مشتريات الخدمات والموردين");

  const showDashboardShortcut = isPathAllowedForUser(user, "/dashboard") && (isAdminOrDev || isModuleAllowed(user, "sys_travel"));
  const canUseGlobalSearch = isModuleAllowed(user, "sys_travel") || isModuleAllowed(user, "sys_services") || isModuleAllowed(user, "sys_sales");
  const canViewWebsiteNotifications = isModuleAllowed(user, "sys_website") || isModuleAllowed(user, "sys_travel") || isModuleAllowed(user, "sys_services") || isModuleAllowed(user, "sys_admin");

  const [licenseBlockedReason, setLicenseBlockedReason] = useState<string | null>(null);
  const [deviceHwid, setDeviceHwid] = useState<string>("");
  const [copiedHwid, setCopiedHwid] = useState(false);
  const [devLoginOpen, setDevLoginOpen] = useState(false);
  const [devUser, setDevUser] = useState("developer");
  const [devPass, setDevPass] = useState("");
  const [devLoading, setDevLoading] = useState(false);
  const [devError, setDevError] = useState<string | null>(null);
  const [lockActivationCode, setLockActivationCode] = useState("");
  const [lockActivating, setLockActivating] = useState(false);
  const [lockActivationError, setLockActivationError] = useState<string | null>(null);
  const [lockSuccessModalData, setLockSuccessModalData] = useState<any>(null);

  const handleLockActivateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lockActivationCode.trim()) return;
    setLockActivating(true);
    setLockActivationError(null);
    try {
      const res = await fetch("/api/licenses/activate-with-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activation_code: lockActivationCode.trim(),
          device_id: deviceHwid
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "كود الترخيص غير مطابق لبصمة الجهاز");
      setLockActivationCode("");
      setLicenseBlockedReason(null);
      setLockSuccessModalData(data);
    } catch (err: any) {
      setLockActivationError(err.message || "فشل تفعيل كود الترخيص");
    } finally {
      setLockActivating(false);
    }
  };

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState<"all" | "embassy" | "supplier" | "whatsapp" | "bookings">("all");
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [notifOpen]);

  const { data: notifData } = useQuery<{
    pendingCount: number;
    bookingsCount: number;
    inquiriesCount: number;
    embassyMessagesCount?: number;
    supplierMessagesCount?: number;
    whatsappMessagesCount?: number;
    otherWhatsappMessagesCount?: number;
    items: Array<{
      id: string;
      messageId?: number;
      entityType: "embassy_message" | "supplier_message" | "whatsapp_message" | "website_booking" | "website_inquiry";
      entityId: number;
      phone?: string;
      contactName?: string;
      contactType?: string;
      title: string;
      subtitle: string;
      status: string;
      createdAt?: string;
      href: string;
    }>;
  }>({
    queryKey: ["admin-notifications"],
    enabled: Boolean(user) && canViewWebsiteNotifications,
    queryFn: async () => {
      const tok =
        (typeof window !== "undefined"
          ? sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")
          : "") ?? "";
      if (!tok) {
        return {
          pendingCount: 0,
          bookingsCount: 0,
          inquiriesCount: 0,
          embassyMessagesCount: 0,
          supplierMessagesCount: 0,
          whatsappMessagesCount: 0,
          otherWhatsappMessagesCount: 0,
          items: []
        };
      }
      const res = await fetch("/api/admin/notifications", {
        headers: { Authorization: `Bearer ${tok}` }
      });
      if (!res.ok) {
        return {
          pendingCount: 0,
          bookingsCount: 0,
          inquiriesCount: 0,
          embassyMessagesCount: 0,
          supplierMessagesCount: 0,
          whatsappMessagesCount: 0,
          otherWhatsappMessagesCount: 0,
          items: []
        };
      }
      return res.json();
    },
    refetchInterval: () => (typeof document !== "undefined" && document.hidden ? false : 15000),
    refetchIntervalInBackground: false,
    staleTime: 15000
  });

  const handleMarkNotificationRead = async (item: { phone?: string; id?: string; entityId?: number; href: string }) => {
    try {
      const tok =
        (typeof window !== "undefined"
          ? sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")
          : "") ?? "";
      await fetch("/api/admin/notifications/mark-read", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
        },
        body: JSON.stringify({
          phone: item.phone,
          id: item.entityId,
        }),
      });
    } catch (e) {}

    setNotifOpen(false);
    setLocation(item.href);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("omnifly:notification-navigate", { detail: item })
      );
    }
    queryClient.invalidateQueries({ queryKey: ["admin-notifications"] });
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      const tok =
        (typeof window !== "undefined"
          ? sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")
          : "") ?? "";
      await fetch("/api/admin/notifications/mark-read", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
        },
        body: JSON.stringify({ all: true }),
      });
    } catch (e) {}
    queryClient.invalidateQueries({ queryKey: ["admin-notifications"] });
    queryClient.invalidateQueries({ queryKey: ["whatsapp-chat-conversations"] });
  };

  const { data: licenseStatusData } = useQuery<any>({
    queryKey: ["license-status", user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const tok = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : "") ?? "";
      const res = await fetch("/api/license/status", {
        headers: tok ? { Authorization: `Bearer ${tok}` } : {},
      });
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: 120000,
    refetchInterval: () => (typeof document !== "undefined" && document.hidden ? false : 120000),
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (licenseStatusData) {
      if (licenseStatusData.blocked && !isDeveloper) {
        setLicenseBlockedReason(licenseStatusData.reason || "توقف الترخيص");
      } else {
        setLicenseBlockedReason(null);
      }
    }
  }, [licenseStatusData, isDeveloper]);

  const { data: syncIndicator } = useQuery<{
    mode: string;
    status: string;
    pendingUploadsCount: number;
    unresolvedConflictsCount: number;
  } | null>({
    queryKey: ["sync-status-indicator", user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const tok = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : "") ?? "";
      if (!tok) return null;
      const sRes = await fetch("/api/sync/status", {
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (!sRes.ok) return null;
      const sData = await sRes.json();
      return {
        mode: sData.mode || "cloud",
        status: sData.status || "Connected",
        pendingUploadsCount: Number(sData.pendingUploadsCount || 0),
        unresolvedConflictsCount: Number(sData.unresolvedConflictsCount || 0),
      };
    },
    staleTime: 120000,
    refetchInterval: () => (typeof document !== "undefined" && document.hidden ? false : 120000),
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (licenseBlockedReason) {
      fetch("/api/licenses/device-info")
        .then((r) => r.json())
        .then((d) => {
          if (d.deviceId) setDeviceHwid(d.deviceId);
        })
        .catch(() => {});
    }
  }, [licenseBlockedReason]);

  const handleGoToLogin = () => {
    try {
      logout();
    } catch (e) {
      localStorage.removeItem("pos_token");
      sessionStorage.removeItem("pos_token");
    }
    window.location.href = "/login?role=developer&blocked=true";
  };

  const handleCopyHwid = () => {
    if (!deviceHwid) return;
    navigator.clipboard.writeText(deviceHwid);
    setCopiedHwid(true);
    setTimeout(() => setCopiedHwid(false), 3000);
  };

  const handleQuickDevLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setDevLoading(true);
    setDevError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: devUser.trim(), password: devPass }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || "بيانات دخول المطور غير صحيحة");
      }
      if (data.user?.role !== "developer" && data.user?.username?.toLowerCase() !== "developer") {
        throw new Error("هذا الحساب ليس حساب مطور النظام المصرح له");
      }
      login(data.token, data.user);
      setLicenseBlockedReason(null);
      setDevLoginOpen(false);
      setLocation("/licenses");
    } catch (err: any) {
      setDevError(err.message || "فشل تسجيل الدخول للمطور");
    } finally {
      setDevLoading(false);
    }
  };

  // Change Password Modal State
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [pwdForm, setPwdForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [pwdLoading, setPwdLoading] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  // Mobile navigation drawer state
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location]);

  // Full URL State for Sidebar Active Link Matching
  const searchStr = useSearch();
  const currSearchUrl = searchStr ? `${location}?${searchStr}` : location;

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);

    if (pwdForm.newPassword !== pwdForm.confirmPassword) {
      setPwdError("كلمتا المرور غير متطابقتين");
      return;
    }
    if (pwdForm.newPassword.length < 4) {
      setPwdError("كلمة المرور الجديدة يجب أن تكون 4 أحرف/أرقام على الأقل");
      return;
    }

    setPwdLoading(true);
    try {
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : "") ?? "";
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          currentPassword: pwdForm.currentPassword,
          newPassword: pwdForm.newPassword
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "فشل تغيير كلمة السر");
      }

      setPwdSuccess("تم تغيير كلمة السر بنجاح ✅");
      setPwdForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setTimeout(() => {
        setChangePasswordOpen(false);
        setPwdSuccess(null);
      }, 2000);
    } catch (err: any) {
      setPwdError(err.message || "فشل تغيير كلمة السر");
    } finally {
      setPwdLoading(false);
    }
  };

  // Systems Definition matching the Travel & Tourism ERP layout and structure
  const allSystemModules: SystemModule[] = [
    {
      id: "sys_website",
      title: "إدارة الموقع الإلكتروني للعملاء",
      icon: Globe,
      systemKey: "sys_website",
      items: [
        ...(!isBranchWebsiteManager && !isBranchManager
          ? [
              { name: "الإدارة المركزية للموقع والهوية (HQ)", href: "/website-management", icon: Globe, highlight: true },
            ]
          : []),
        { name: "إدارة موقع الفرع (مستقل)", href: "/branch-website", icon: Building2, highlight: true },
        { name: "معاينة الموقع الإلكتروني", href: "/portal?preview=1", icon: ExternalLink, highlight: true },
        ...(!isBranchWebsiteManager
          ? [
              { name: "بوابة المسافر وتتبع التأشيرات B2C", href: "/travel-b2c-portal", icon: UserCheck },
              { name: "بوابة الشركات والمؤسسات B2B Portal", href: "/travel-b2b-portal", icon: Building2 },
              { name: "مركز تنبيهات الواتساب WhatsApp & SMS", href: "/travel-notifications-hub", icon: MessageSquare },
            ]
          : []),
      ]
    },
    {
      id: "sys_enterprise",
      title: "الأنظمة العالمية المتقدمة Enterprise Hub",
      icon: Sparkles,
      systemKey: "sys_enterprise",
      items: [
        { name: "بوابة الربط المباشر IATA NDC & AIR/MIR", href: "/travel-ndc-hub", icon: Radio, highlight: true },
        { name: "محلل وشاشة أوامر GDS Terminal & PNR", href: "/travel-gds-terminal", icon: Terminal, highlight: true },
        { name: "مجمع الفنادق ومحرك الهوامش Aggregator", href: "/travel-hotel-aggregator", icon: Building2, highlight: true },
        { name: "إدارة مقاعد التشارتر وغرف Allotments", href: "/travel-charter-allotments", icon: Layers, highlight: true },
        { name: "الفوترة الإلكترونية ZATCA & تقييم FX", href: "/travel-zatca-compliance", icon: FileCheck2, highlight: true },
        { name: "بطاقات الشركات الافتراضية Virtual Cards VCC", href: "/travel-vcc-payments", icon: CreditCard, highlight: true },
        { name: "المساعد الذكي لتخطيط البرامج Smart Itinerary", href: "/travel-smart-itinerary", icon: Sparkles, highlight: true },
        { name: "بوابة الشركات والمؤسسات B2B Portal", href: "/travel-b2b-portal", icon: Building2 },
        { name: "بوابة المسافر وتتبع التأشيرات B2C", href: "/travel-b2c-portal", icon: UserCheck },
        { name: "مطابقة فواتير الإياتا IATA BSP & ADM", href: "/travel-bsp-reconciliation", icon: Scale },
        { name: "مركز تنبيهات وربط واتساب Meta Cloud API", href: "/travel-notifications-hub", icon: MessageSquare, highlight: true },
        { name: "طباعة التذاكر الحرارية وبطاقات ATB", href: "/travel-atb-printing", icon: Printer }
      ]
    },
    {
      id: "sys_travel",
      title: "نظام السفريات والسياحة ERP",
      icon: Plane,
      systemKey: "sys_travel",
      items: [
        { name: "مركز العمليات والمتابعة اليومية", href: "/travel-operations", icon: Calendar, highlight: true },
        { name: "شاشة الحجز السريع الذكية Wizard", href: "/travel-wizard", icon: Sparkles, highlight: true },
        { name: "لوحة مؤشرات الإدارة والرقابة", href: "/travel-manager-dashboard", icon: BarChart3 },
        { name: "سلسلة الاعتمادات والموافقات Approvals", href: "/travel-approvals", icon: ShieldCheck },
        { name: "فروع ومكاتب السياحة Multi-Branch", href: "/travel-branches-hub", icon: Building2 },
        { name: "مهام ومتابعات موظفي السياحة", href: "/travel-tasks", icon: ListTodo },
        { name: "إدارة العملاء والشركات CRM", href: "/customers", icon: Users },
        { name: "إدارة المسافرين والجوازات Passengers", href: "/passengers", icon: Luggage },
        { name: "جوازات السفر والوثائق Document Center", href: "/travel-documents", icon: FileText },
        { name: "إعدادات السياحة وقواعد العمل Rules", href: "/travel-settings", icon: Settings }
      ]
    },
    {
      id: "sys_services",
      title: "خدمات وحجوزات السفر",
      icon: Globe,
      systemKey: "sys_services",
      items: [
        { name: "حجوزات وتذاكر الطيران Flight Tickets", href: "/travel-bookings", icon: Ticket },
        { name: "حجوزات تذاكر النقل البري والباصات", href: "/travel-bus-tickets", icon: Bus, highlight: true },
        { name: "فواتير ومردود الخدمات والاسترجاع Refunds", href: "/travel-refunds", icon: RotateCcw, highlight: true },
        { name: "تعديلات وإعادة إصدار الرحلات Modifies", href: "/travel-modifications", icon: RefreshCw },
        { name: "دليل الفنادق والمنتجعات Hotels Catalog", href: "/travel-hotels-db", icon: Building2 },
        { name: "حجوزات الفنادق Hotel Bookings", href: "/travel-hotels", icon: Hotel },
        { name: "معاملات وخدمات التأشيرات Visas", href: "/travel-visas", icon: Globe, highlight: true },
        { name: "إدارة السفارات والقنصليات Embassy Management", href: "/travel-embassies", icon: Landmark, highlight: true },
        { name: "برامج وباقات الرحلات السياحية Packages", href: "/travel-packages", icon: Compass },
        { name: "إدارة النقل واللوجستيات Logistics", href: "/travel-transport", icon: Truck },
        { name: "التأمين الصحي والسياحي Insurance", href: "/travel-insurance", icon: ShieldCheck },
        { name: "شركات الطيران والوكلاء Airlines", href: "/travel-airlines", icon: Plane },
        { name: "المطارات والوجهات الدولية Airports", href: "/travel-airports", icon: MapPin }
      ]
    },
    {
      id: "sys_sales",
      title: "المبيعات والفواتير السياحية",
      icon: TrendingUp,
      systemKey: "sys_sales",
      items: [
        { name: "الفواتير والمبيعات المركزية Invoices", href: "/travel-invoices", icon: Receipt, highlight: true },
        { name: "عروض الأسعار السياحية Quotations", href: "/travel-quotations", icon: FileText },
        { name: "إدارة العمولات والأرباح Commissions", href: "/travel-commissions", icon: Coins },
        { name: "تقرير كشف حساب المبيعات والعملاء", href: "/reports/cashier-statement", icon: FileSpreadsheet },
        { name: "مركز التقارير السياحية والتحليلية", href: "/travel-reports", icon: BarChart3 }
      ]
    },
    {
      id: "sys_purchases",
      title: "مشتريات الخدمات والموردين",
      icon: ShoppingBag,
      systemKey: "sys_purchases",
      items: [
        { name: "طلبات شراء وحجز الخدمات", href: "/travel-procurement?tab=requests", icon: ClipboardList },
        { name: "عروض أسعار الموردين والمقارنة", href: "/travel-procurement?tab=rfqs", icon: FileCheck },
        { name: "أوامر وشراء خدمات التذاكر", href: "/travel-procurement?tab=orders", icon: ShoppingBag },
        { name: "فواتير مشتريات خطوط الطيران والفنادق", href: "/travel-procurement?tab=invoices", icon: Receipt },
        { name: "شبكة الموردين والوكلاء المعتمدين", href: "/travel-suppliers", icon: Users },
        { name: "سندات دفع الموردين والتسويات", href: "/travel-procurement?tab=payments", icon: Wallet },
        { name: "عقود الموردين وتحليلات الأسعار", href: "/travel-procurement?tab=contracts", icon: FileText },
        { name: "تقارير المشتريات السياحية", href: "/travel-procurement?tab=reports", icon: BarChart3 }
      ]
    },
    {
      id: "sys_accounting",
      title: "نظام الحسابات العامة والقيود",
      icon: Landmark,
      systemKey: "sys_accounting",
      items: [
        { name: "لوحة البيانات والمؤشرات المالية", href: "/accounting?tab=dashboard", icon: LayoutDashboard },
        { name: "شجرة الحسابات والدليل المحاسبي", href: "/accounting?tab=chart", icon: BookOpen },
        { name: "دفتر اليومية العامة والقيود الآلية", href: "/accounting?tab=journal", icon: FileText },
        { name: "سند قبض", href: "/accounting?tab=receipt_vouchers", icon: Receipt },
        { name: "سند صرف", href: "/accounting?tab=payment_vouchers", icon: Wallet },
        { name: "القيود اليومية", href: "/accounting?tab=manual_journal_entry", icon: FileSpreadsheet },
        { name: "إدارة الصناديق والخزائن المالية", href: "/accounting?tab=safes", icon: Wallet },
        { name: "الحسابات البنكية والتحويلات", href: "/accounting?tab=banks", icon: Landmark },
        { name: "مراكز التكلفة للفروع والخدمات", href: "/accounting?tab=cost_centers", icon: Layers },
        { name: "إدارة المصروفات والمدفوعات", href: "/expenses", icon: Coins },
        { name: "إدارة الأصول الثابتة والإهلاكات", href: "/accounting?tab=assets", icon: Building2 },
        { name: "ميزان المراجعة والقوائم المالية", href: "/accounting?tab=trial_balance", icon: Scale },
        { name: "الفترات المالية والإغلاقات", href: "/accounting?tab=periods", icon: Clock },
        { name: "التقارير الحسابية والختامية", href: "/accounting?tab=reports", icon: BarChart3 }
      ]
    },
    {
      id: "sys_hr",
      title: "نظام شؤون الموظفين والوكلاء",
      icon: Users,
      systemKey: "sys_hr",
      items: [
        { name: "بيانات موظفي ومندوبي السياحة", href: "/hr?view=employees", icon: Users },
        { name: "الحضور والانصراف والورديات", href: "/hr?view=attendance", icon: Clock },
        { name: "مسير المرتبات وعمولات المبيعات", href: "/hr?view=salaries", icon: Wallet },
        { name: "سلف ومستحقات الموظفين", href: "/hr?view=loans", icon: Coins },
        { name: "الإجازات والجزاءات والعهد", href: "/hr?view=leaves", icon: FileText },
        { name: "قائمة التكويد والتهيئة للإدارات", href: "/hr?view=hr_coding_jobs", icon: ListTodo },
        { name: "تقارير ومؤشرات شؤون الموظفين", href: "/hr?view=reports_tab", icon: BarChart3 }
      ]
    },
    {
      id: "sys_admin",
      title: "إدارة وتهيئة النظام",
      icon: ShieldCheck,
      systemKey: "sys_admin",
      items: [
        { name: "إدارة المستخدمين والأذونات السياحية", href: "/users", icon: Users },
        { name: "سجل التدقيق والرقابة والأمان", href: "/audit", icon: ShieldAlert },
        { name: "العملات وأسعار الصرف المتعددة", href: "/currencies", icon: Coins },
        { name: "تصميم الترويسة والوثائق والسندات", href: "/document-print-settings", icon: Palette },
        { name: "النسخ الاحتياطي واستعادة البيانات", href: "/backup-restore", icon: Database },
        { name: "مركز المزامنة السحابية والمحلية", href: "/sync-center", icon: Cloud },
        { name: "إعدادات الجهاز الرئيسي (Main Server)", href: "/main-server-settings", icon: Server, highlight: true },
        { name: "إدارة الأجهزة المتصلة والشبكة (LAN)", href: "/device-management", icon: Laptop, highlight: true },
        ...(isDeveloper ? [{ name: "تراخيص التشغيل والتفعيل", href: "/licenses", icon: KeyRound }] : []),
        { name: "سجل الطباعة والتحكم", href: "/print-log", icon: Printer },
        { name: "إعدادات النظام العامة", href: "/settings", icon: Settings },
        { name: "🔑 تغيير كلمة السر", isAction: "change_password", icon: Lock }
      ]
    },
    {
      id: "sys_help",
      title: "المساعدة والدعم",
      icon: HelpCircle,
      systemKey: "sys_help",
      items: [
        { name: "🎨 برشورات وكتالوجات النظام", href: "/brochures", icon: Image, highlight: true },
        { name: "دليل الاستخدام والتشغيل التفصيلي", href: "/system-guide", icon: BookOpen }
      ]
    }
  ];

  // Module & role-based filtering logic
  const getVisibleSystems = (): SystemModule[] => {
    if (isDeveloper) {
      return allSystemModules;
    }

    const filterTasksByGranularPerms = (items: SystemTask[]) =>
      items.filter((item) => {
        if (item.isAction === "change_password") return true;
        if (!item.href) return true;
        if (item.href.startsWith("/portal") || item.href.startsWith("/website")) return true;
        return isPathAllowedForUser(user, item.href);
      });

    const branchAdminItems: SystemTask[] = [
      { name: "إدارة مستخدمي الفرع والأذونات", href: "/users", icon: Users },
      { name: "سجل التدقيق والرقابة للفرع", href: "/audit", icon: ShieldAlert },
      { name: "العملات وأسعار الصرف المتعددة", href: "/currencies", icon: Coins },
      { name: "تصميم الترويسة والوثائق للفرع", href: "/document-print-settings", icon: Palette },
      { name: "سجل الطباعة والتحكم", href: "/print-log", icon: Printer },
      { name: "🔑 تغيير كلمة السر", isAction: "change_password", icon: Lock },
    ];

    // Explicit allowed_modules configuration strictly filters modules for any user
    if (hasExplicitModules || isWebsiteManager) {
      const filtered = allSystemModules.filter((s) => isModuleAllowed(user, s.id));
      return filtered
        .map((s) => {
          if (s.id === "sys_admin" && !isAdminOrDev) {
            const adminCandidates = isBranchAdminOrManager
              ? branchAdminItems
              : isModuleAllowed(user, "sys_admin")
                ? s.items
                : s.items.filter((item) => item.isAction === "change_password");
            return {
              ...s,
              items: filterTasksByGranularPerms(adminCandidates),
            };
          }
          return {
            ...s,
            items: isAdminOrDev ? s.items : filterTasksByGranularPerms(s.items),
          };
        })
        .filter((s) => s.items.length > 0);
    }

    let list = allSystemModules;
    if (isAdminOrDev) {
      return allSystemModules;
    }

    if (isCashier) {
      list = allSystemModules.filter((s) => ["sys_enterprise", "sys_travel", "sys_services", "sys_sales", "sys_admin", "sys_help"].includes(s.id));
    } else if (isSales || isGdsSpec) {
      list = allSystemModules.filter((s) => ["sys_travel", "sys_services", "sys_sales", "sys_admin", "sys_help"].includes(s.id));
    } else if (isPurchasing) {
      list = allSystemModules.filter((s) => ["sys_purchases", "sys_admin", "sys_help"].includes(s.id));
    } else if (isAccountant) {
      list = allSystemModules.filter((s) => ["sys_enterprise", "sys_travel", "sys_services", "sys_sales", "sys_purchases", "sys_accounting", "sys_admin", "sys_help"].includes(s.id));
    } else if (isInventory) {
      list = allSystemModules.filter((s) => ["sys_services", "sys_purchases", "sys_admin", "sys_help"].includes(s.id));
    } else if (isHr) {
      list = allSystemModules.filter((s) => ["sys_hr", "sys_admin", "sys_help"].includes(s.id));
    }

    // Filter sys_admin and granular per-task permissions
    if (!isAdminOrDev) {
      list = list
        .map((s) => {
          if (s.id === "sys_admin") {
            const adminCandidates = isBranchAdminOrManager
              ? branchAdminItems
              : s.items.filter((item) => item.isAction === "change_password");
            return {
              ...s,
              items: filterTasksByGranularPerms(adminCandidates),
            };
          }
          return {
            ...s,
            items: filterTasksByGranularPerms(s.items),
          };
        })
        .filter((s) => s.items.length > 0);
    }

    return list;
  };

  const visibleSystems = useMemo(
    () => getVisibleSystems(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isDeveloper, hasExplicitModules, isWebsiteManager, isBranchWebsiteManager, isBranchManager, isBranchAdminOrManager, isAdminOrDev, isCashier, isSales, isGdsSpec, isPurchasing, isAccountant, isInventory, isHr, user]
  );

  // State to track which system accordion dropdown is currently open
  const [openSystems, setOpenSystems] = useState<Record<string, boolean>>(() => {
    let saved: Record<string, boolean> = {};
    try {
      const raw = sessionStorage.getItem("admin_open_systems");
      if (raw) saved = JSON.parse(raw);
    } catch (e) {}

    const initialState: Record<string, boolean> = { ...saved };

    if (
      location.startsWith("/website-management") ||
      location.startsWith("/travel/website-management") ||
      location.startsWith("/branch-website") ||
      location.startsWith("/travel/branch-website")
    ) {
      initialState["sys_website"] = true;
    } else if (isCashier && isModuleAllowed(user, "sys_sales")) {
      initialState["sys_sales"] = true;
    } else {
      if (location.startsWith("/travel-ndc") || location.startsWith("/travel-gds") || location.startsWith("/travel-hotel-aggregator") || location.startsWith("/travel-charter") || location.startsWith("/travel-zatca") || location.startsWith("/travel-vcc") || location.startsWith("/travel-smart") || location.startsWith("/travel-b2b") || location.startsWith("/travel-b2c") || location.startsWith("/travel-bsp") || location.startsWith("/travel-notifications") || location.startsWith("/travel-atb")) {
        initialState["sys_enterprise"] = true;
      } else if (location.startsWith("/travel-operations") || location.startsWith("/travel-wizard") || location.startsWith("/travel-manager") || location.startsWith("/travel-approvals") || location.startsWith("/travel-branches") || location.startsWith("/travel-tasks") || location.startsWith("/travel-documents") || location.startsWith("/travel-settings") || location.startsWith("/passengers") || location.startsWith("/customers")) {
        initialState["sys_travel"] = true;
      } else if (location.startsWith("/travel-bookings") || location.startsWith("/travel-refunds") || location.startsWith("/travel-modifications") || location.startsWith("/travel-hotels") || location.startsWith("/travel-visas") || location.startsWith("/travel-embassies") || location.startsWith("/travel-packages") || location.startsWith("/travel-transport") || location.startsWith("/travel-bus") || location.startsWith("/travel-insurance") || location.startsWith("/travel-airlines") || location.startsWith("/travel-airports")) {
        initialState["sys_services"] = true;
      } else if (location.startsWith("/travel-invoices") || location.startsWith("/travel-quotations") || location.startsWith("/travel-commissions") || location.startsWith("/travel-reports") || location.startsWith("/reports")) {
        initialState["sys_sales"] = true;
      } else if (location.startsWith("/travel-procurement") || location.startsWith("/travel-suppliers") || location.startsWith("/suppliers") || location.startsWith("/purchases")) {
        initialState["sys_purchases"] = true;
      } else if (location.startsWith("/accounting") || location.startsWith("/expenses")) {
        initialState["sys_accounting"] = true;
      } else if (location.startsWith("/hr")) {
        initialState["sys_hr"] = true;
      } else if (location.startsWith("/users") || location.startsWith("/audit") || location.startsWith("/licenses") || location.startsWith("/sync-center") || location.startsWith("/cloud-sync") || location.startsWith("/main-server-settings") || location.startsWith("/device-management") || location.startsWith("/settings") || location.startsWith("/currencies") || location.startsWith("/document-print-settings") || location.startsWith("/branches") || location.startsWith("/backup-restore")) {
        initialState["sys_admin"] = true;
      } else if (location.startsWith("/brochures") || location.startsWith("/system-guide")) {
        initialState["sys_help"] = true;
      }
    }

    if (visibleSystems.length > 0 && !visibleSystems.some((s) => initialState[s.id])) {
      initialState[visibleSystems[0].id] = true;
    }

    return initialState;
  });

  // Ensure relevant system accordion is auto-opened when navigating
  useEffect(() => {
    if (location.startsWith("/brochures") || location.startsWith("/system-guide")) {
      setOpenSystems((prev) => ({ ...prev, sys_help: true }));
    } else if (
      location.startsWith("/website-management") ||
      location.startsWith("/travel/website-management") ||
      location.startsWith("/branch-website") ||
      location.startsWith("/travel/branch-website")
    ) {
      setOpenSystems((prev) => ({ ...prev, sys_website: true }));
    } else if (visibleSystems.length === 1) {
      setOpenSystems((prev) => ({ ...prev, [visibleSystems[0].id]: true }));
    }
  }, [location, visibleSystems.length]);

  useEffect(() => {
    try {
      sessionStorage.setItem("admin_open_systems", JSON.stringify(openSystems));
    } catch (e) {}
  }, [openSystems]);

  const scrollSaveTimerRef = useRef<number | null>(null);

  const toggleSystem = (sysId: string) => {
    saveScrollState();
    setOpenSystems((prev) => {
      const willOpen = !prev[sysId];
      const next = { ...prev, [sysId]: willOpen };
      try {
        sessionStorage.setItem("admin_open_systems", JSON.stringify(next));
      } catch (e) {}
      if (willOpen) {
        const mod = visibleSystems.find((s) => s.id === sysId);
        if (mod) {
          prefetchRoutes(mod.items.map((item) => item.href));
        }
      }
      return next;
    });
  };

  const handleSidebarScroll = () => {
    if (!sidebarNavRef.current) return;
    if (scrollSaveTimerRef.current !== null) return;
    scrollSaveTimerRef.current = window.setTimeout(() => {
      scrollSaveTimerRef.current = null;
      if (sidebarNavRef.current) {
        try {
          sessionStorage.setItem("admin_sidebar_scroll", String(sidebarNavRef.current.scrollTop));
        } catch {}
      }
    }, 150);
  };

  const saveScrollState = () => {
    if (sidebarNavRef.current) {
      try {
        sessionStorage.setItem("admin_sidebar_scroll", String(sidebarNavRef.current.scrollTop));
      } catch {}
    }
  };

  useLayoutEffect(() => {
    try {
      const savedScroll = sessionStorage.getItem("admin_sidebar_scroll");
      if (savedScroll !== null && sidebarNavRef.current) {
        sidebarNavRef.current.scrollTop = Number(savedScroll);
      }
    } catch {}
    return () => {
      if (scrollSaveTimerRef.current !== null) {
        clearTimeout(scrollSaveTimerRef.current);
      }
    };
  }, []);

  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);

  // Keyboard shortcut Ctrl+K for Global Search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        if (!canUseGlobalSearch) return;
        e.preventDefault();
        setGlobalSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canUseGlobalSearch]);

  const handleLogout = () => {
    logoutMutation.mutate(undefined, {
      onSuccess: () => {
        if (typeof window !== "undefined") {
          sessionStorage.removeItem("pos_token");
          localStorage.removeItem("pos_token");
        }
        window.location.href = "/login";
      }
    });
  };

  return (
    <div className="flex h-[100dvh] w-full bg-background text-foreground overflow-hidden" dir="rtl">
      {/* Global Search Dialog (mounted only when opened) */}
      {globalSearchOpen && (
        <TravelGlobalSearch open={globalSearchOpen} onOpenChange={setGlobalSearchOpen} />
      )}

      {/* Mobile Off-Canvas Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm transition-opacity"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-50 w-80 max-w-[85vw] bg-slate-950 text-slate-100 flex flex-col border-l border-slate-800 shadow-2xl animate-in slide-in-from-right duration-300 h-full">
            <div className="h-16 flex items-center justify-between border-b border-slate-800 px-4 bg-slate-900 shrink-0">
              <div className="flex items-center gap-2.5">
                <AppIcon className="w-8 h-8 rounded-lg border border-amber-500/30 object-contain bg-white p-0.5" />
                <div>
                  <h2 className="text-sm font-black text-white">OmniFly Pro</h2>
                  <span className="text-[10px] text-amber-400 font-bold block">جميع أنظمة المؤسسة</span>
                </div>
              </div>
              <button
                onClick={() => setMobileOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {showDashboardShortcut && (
              <div className="p-2 border-b border-slate-800/60 bg-slate-900/40">
                <Link
                  href="/dashboard"
                  onMouseEnter={() => prefetchRoute("/dashboard")}
                  onFocus={() => prefetchRoute("/dashboard")}
                  onPointerDown={() => prefetchRoute("/dashboard")}
                  onClick={() => { saveScrollState(); setMobileOpen(false); }}
                >
                  <div className={cn(
                    "flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border",
                    location === "/dashboard"
                      ? "bg-amber-500 text-slate-950 border-amber-400 font-black shadow-md"
                      : "bg-slate-900/90 hover:bg-slate-800 text-slate-200 border-slate-800"
                  )}>
                    <div className="flex items-center gap-2">
                      <LayoutDashboard className="w-4 h-4 text-amber-400" />
                      <span>لوحة القيادة والمؤشرات</span>
                    </div>
                    <ChevronLeft className="w-3.5 h-3.5 opacity-60" />
                  </div>
                </Link>
              </div>
            )}

            <div className="flex-1 py-3 px-3 overflow-y-auto space-y-2.5 scrollbar-thin">
              {visibleSystems.map((sys, idx) => {
                const SysIcon = sys.icon;
                const isOpen = !!openSystems[sys.id];
                return (
                  <div key={`m-${sys.id}`} className="space-y-1.5">
                    <div
                      onClick={() => toggleSystem(sys.id)}
                      className={cn(
                        "relative w-full overflow-hidden rounded-2xl p-2.5 flex items-center justify-between cursor-pointer transition-all duration-200 shadow-md border group select-none",
                        isOpen
                          ? "bg-slate-900 border-blue-500/80 ring-1 ring-blue-500/50 shadow-lg"
                          : "bg-slate-900/90 hover:bg-slate-800/90 border-slate-800 hover:border-slate-700"
                      )}
                    >
                      <div className="absolute right-0 top-0 bottom-0 w-2.5 bg-gradient-to-b from-blue-500 via-blue-600 to-blue-700 rounded-r-2xl"></div>
                      <div className="flex items-center gap-3 pr-2.5 overflow-hidden">
                        <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-500 to-blue-700 border-2 border-white/90 flex items-center justify-center text-white shadow-md shrink-0">
                          <SysIcon className="w-4 h-4 text-white stroke-[2.4]" />
                        </div>
                        <span className="text-sm font-extrabold text-white truncate tracking-wide">
                          {sys.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 pl-1">
                        {isOpen ? <ChevronDown className="w-4 h-4 text-blue-400 font-bold" /> : <ChevronLeft className="w-4 h-4 text-slate-400" />}
                      </div>
                    </div>

                    {isOpen && (
                      <div className="mr-3 pl-1 pr-3 my-1 space-y-1 border-r-2 border-blue-500/60 animate-in fade-in duration-200">
                        {sys.items.map((item, idx) => {
                          if (item.isAction === "change_password") {
                            return (
                              <button
                                key={`m-action-${sys.id}-${idx}`}
                                type="button"
                                onClick={() => {
                                  saveScrollState();
                                  setMobileOpen(false);
                                  setChangePasswordOpen(true);
                                }}
                                className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-amber-400 hover:bg-amber-500/20 text-right my-1 border border-amber-500/30"
                              >
                                <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                <span className="truncate">{item.name}</span>
                              </button>
                            );
                          }
                          const ItemIcon = item.icon;
                          const isActive = item.href ? (
                            currSearchUrl === item.href ||
                            (item.href.includes("?tab=") && currSearchUrl === item.href) ||
                            (!item.href.includes("?") && location === item.href)
                          ) : false;

                          return (
                            <Link
                              key={`m-nav-${sys.id}-${item.href || idx}`}
                              href={item.href || "#"}
                              onMouseEnter={() => prefetchRoute(item.href)}
                              onFocus={() => prefetchRoute(item.href)}
                              onPointerDown={() => prefetchRoute(item.href)}
                              onClick={() => {
                                saveScrollState();
                                setMobileOpen(false);
                                if (item.href?.includes("?")) {
                                  queueMicrotask(() => window.dispatchEvent(new Event("popstate")));
                                }
                              }}
                            >
                              <div className={cn(
                                "flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer",
                                isActive
                                  ? "bg-blue-600 text-white font-black shadow-md border border-blue-400/50"
                                  : item.highlight
                                  ? "bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 border border-amber-500/20"
                                  : "text-slate-300 hover:text-white hover:bg-slate-800/80"
                              )}>
                                <div className="flex items-center gap-2 overflow-hidden">
                                  <ItemIcon className={cn("w-3.5 h-3.5 shrink-0", isActive ? "text-white" : "text-blue-400/80")} />
                                  <span className="truncate">{item.name}</span>
                                </div>
                                {isActive && <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse shrink-0"></span>}
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="p-3 border-t border-slate-800 bg-slate-900 shrink-0 space-y-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-amber-600 text-white flex items-center justify-center font-black text-xs">
                  {user?.name ? user.name.charAt(0) : "م"}
                </div>
                <div className="flex-1 overflow-hidden">
                  <p className="text-xs font-extrabold text-white truncate">{user?.name || "مستخدم النظام"}</p>
                  <p className="text-[10px] text-slate-400 truncate">
                    {isDeveloper ? "مطور ومبرمج" : isBranchWebsiteManager ? "مسؤول موقع فرع" : isWebsiteManager ? "مسؤول الموقع الإلكتروني" : isBranchManager ? "مدير فرع" : isAdminOrDev ? "مدير النظام العام" : "مستخدم النظام"}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    setChangePasswordOpen(true);
                  }}
                  className="flex items-center justify-center gap-1.5 px-2 py-2 text-[11px] text-amber-400 hover:bg-amber-500/15 rounded-xl transition-colors font-bold border border-amber-500/30"
                  title="تغيير كلمة السر"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>كلمة السر</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    handleLogout();
                  }}
                  className="flex items-center justify-center gap-1.5 px-2 py-2 text-[11px] text-red-400 hover:bg-red-500/20 bg-red-500/10 rounded-xl transition-colors font-bold border border-red-500/30 shadow-xs"
                  title="تسجيل الخروج"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>تسجيل خروج</span>
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Desktop Sidebar Navigation */}
      <aside className="hidden lg:flex w-72 bg-slate-950 text-slate-100 flex-col border-l border-slate-800 shadow-xl shrink-0">
        {/* Top Header Branding */}
        <div className="h-16 flex items-center justify-between border-b border-slate-800/80 px-4 bg-slate-900/80 backdrop-blur-md shrink-0">
          <div className="flex items-center gap-3 overflow-hidden">
            <div className="w-10 h-10 rounded-xl border border-amber-500/30 overflow-hidden flex items-center justify-center bg-white p-0.5 shadow-md shrink-0">
              <AppIcon className="w-full h-full object-contain" />
            </div>
            <div className="overflow-hidden min-w-0">
              <h1 className="text-sm font-black text-white leading-tight truncate">
                OmniFly Pro
              </h1>
              <span className="text-[10px] text-amber-400 font-bold tracking-tight block truncate">
                نظام إدارة الطيران والسفريات والمؤسسات
              </span>
            </div>
          </div>
        </div>

        {/* Quick Link to Dashboard if permitted */}
        {showDashboardShortcut && (
          <div className="p-2 border-b border-slate-800/60 bg-slate-900/40">
            <Link
              href="/dashboard"
              onMouseEnter={() => prefetchRoute("/dashboard")}
              onFocus={() => prefetchRoute("/dashboard")}
              onPointerDown={() => prefetchRoute("/dashboard")}
              onClick={saveScrollState}
            >
              <div className={cn(
                "flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border",
                location === "/dashboard"
                  ? "bg-amber-500 text-slate-950 border-amber-400 font-black shadow-md"
                  : "bg-slate-900/90 hover:bg-slate-800 text-slate-200 border-slate-800 hover:border-slate-700"
              )}>
                <div className="flex items-center gap-2">
                  <LayoutDashboard className="w-4 h-4 text-amber-400" />
                  <span>لوحة القيادة والمؤشرات</span>
                </div>
                <ChevronLeft className="w-3.5 h-3.5 opacity-60" />
              </div>
            </Link>
          </div>
        )}

        {/* Sidebar System List - Matched with Image */}
        <div ref={sidebarNavRef} onScroll={handleSidebarScroll} className="flex-1 py-3 px-3 overflow-y-auto space-y-2.5 scrollbar-thin">
          {visibleSystems.map((sys, idx) => {
            const SysIcon = sys.icon;
            const isOpen = !!openSystems[sys.id];

            return (
              <div key={`adminlayout-sys-id-${sys.id || idx}-${idx}`} className="space-y-1.5">
                {/* Main System Button (Matching Image Style) */}
                <div
                  onClick={() => toggleSystem(sys.id)}
                  className={cn(
                    "relative w-full overflow-hidden rounded-2xl p-2.5 flex items-center justify-between cursor-pointer transition-all duration-200 shadow-md border group select-none",
                    isOpen
                      ? "bg-slate-900 border-blue-500/80 ring-1 ring-blue-500/50 shadow-lg"
                      : "bg-slate-900/90 hover:bg-slate-800/90 border-slate-800 hover:border-slate-700"
                  )}
                >
                  {/* Blue Accent Trim / Flag on right edge (Matching photo design) */}
                  <div className="absolute right-0 top-0 bottom-0 w-2.5 bg-gradient-to-b from-blue-500 via-blue-600 to-blue-700 rounded-r-2xl shadow-xs"></div>

                  <div className="flex items-center gap-3 pr-2.5 overflow-hidden">
                    {/* Blue Circular Icon Frame */}
                    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-500 to-blue-700 border-2 border-white/90 flex items-center justify-center text-white shadow-md shrink-0 group-hover:scale-105 transition-transform">
                      <SysIcon className="w-4 h-4 text-white stroke-[2.4]" />
                    </div>

                    {/* System Name Title */}
                    <span className="text-sm font-extrabold text-white group-hover:text-amber-300 transition-colors truncate tracking-wide">
                      {sys.title}
                    </span>
                  </div>

                  {/* Expand Chevron Icon */}
                  <div className="flex items-center gap-1 shrink-0 pl-1">
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-blue-400 font-bold transition-transform" />
                    ) : (
                      <ChevronLeft className="w-4 h-4 text-slate-400 group-hover:text-white transition-colors" />
                    )}
                  </div>
                </div>

                {/* Submenu Dropdown List of Tasks & Operations */}
                {isOpen && (
                  <div className="mr-3 pl-1 pr-3 my-1 space-y-1 border-r-2 border-blue-500/60 animate-in fade-in slide-in-from-top-1 duration-200">
                    {sys.items.map((item, idx) => {
                      if (item.isAction === "change_password") {
                        return (
                          <button
                            key={`action-${sys.id}-${item.isAction || idx}`}
                            type="button"
                            onClick={() => {
                              saveScrollState();
                              setChangePasswordOpen(true);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-amber-400 hover:bg-amber-500/20 hover:text-amber-300 border border-amber-500/30 transition-all text-right cursor-pointer my-1 shadow-xs"
                          >
                            <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <span className="truncate">{item.name}</span>
                          </button>
                        );
                      }

                      const ItemIcon = item.icon;
                      const isActive = item.href ? (
                        currSearchUrl === item.href ||
                        (item.href.includes("?tab=") && currSearchUrl === item.href) ||
                        (!item.href.includes("?") && location === item.href)
                      ) : false;

                      return (
                        <Link
                          key={`nav-${sys.id}-${item.href || item.name}-${idx}`}
                          href={item.href || "#"}
                          onMouseEnter={() => prefetchRoute(item.href)}
                          onFocus={() => prefetchRoute(item.href)}
                          onPointerDown={() => prefetchRoute(item.href)}
                          onClick={() => {
                            saveScrollState();
                            if (item.href?.includes("?")) {
                              queueMicrotask(() => window.dispatchEvent(new Event("popstate")));
                            }
                          }}
                        >
                          <div className={cn(
                            "flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer group",
                            isActive
                              ? "bg-blue-600 text-white font-black shadow-md border border-blue-400/50"
                              : item.highlight
                              ? "bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 border border-amber-500/20"
                              : "text-slate-300 hover:text-white hover:bg-slate-800/80"
                          )}>
                            <div className="flex items-center gap-2 overflow-hidden">
                              <ItemIcon className={cn("w-3.5 h-3.5 shrink-0 transition-transform group-hover:scale-110", isActive ? "text-white" : "text-blue-400/80")} />
                              <span className="truncate">{item.name}</span>
                            </div>
                            {isActive && <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse shrink-0"></span>}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Logged in User Profile Footer */}
        <div className="p-3 border-t border-slate-800/80 bg-slate-900 shrink-0 space-y-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-amber-600 text-white flex items-center justify-center font-black text-sm shadow-md border border-white/20 shrink-0">
              {user?.name ? user.name.charAt(0) : "م"}
            </div>
            <div className="flex-1 overflow-hidden">
              <p className="text-xs font-extrabold text-white truncate">{user?.name || "مستخدم النظام"}</p>
              <p className="text-[10px] text-slate-400 truncate">
                {isDeveloper ? "مطور ومبرمج النظام 💻" : isBranchWebsiteManager ? "مسؤول موقع فرع 🏢" : isWebsiteManager ? "مسؤول الموقع الإلكتروني 🌐" : isBranchManager ? "مدير فرع 🏢" : isAdminOrDev ? "مدير النظام العام 👑" : isCashier ? "كاشير مبيعات 🛒" : isAccountant ? "محاسب مالي 📊" : "مستخدم النظام"}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => setChangePasswordOpen(true)}
              className="flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs text-amber-300 hover:text-amber-200 bg-amber-500/10 hover:bg-amber-500/20 rounded-xl transition-all font-bold border border-amber-500/30 cursor-pointer shadow-xs"
              title="تغيير كلمة السر"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>كلمة السر</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs text-red-300 hover:text-white bg-red-600/20 hover:bg-red-600 rounded-xl transition-all font-bold border border-red-500/40 cursor-pointer shadow-xs"
              title="تسجيل الخروج من النظام"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>خروج</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col overflow-hidden bg-slate-50 min-w-0">
        {/* Top Header Bar with Global Search & Branch Switcher */}
        <header className="h-14 bg-white border-b border-slate-200 px-2 sm:px-4 flex items-center justify-between gap-1.5 shadow-xs shrink-0 print:hidden z-10">
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            {/* Mobile Hamburger Menu Toggle Button */}
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl transition-colors font-bold flex items-center gap-1.5 shadow-2xs shrink-0"
              title="فتح القائمة الرئيسية"
            >
              <Menu className="w-5 h-5 text-slate-800" />
              <span className="text-xs font-black text-slate-900 hidden sm:inline">القائمة</span>
            </button>

            {/* Global Search Button */}
            {canUseGlobalSearch && (
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(true)}
                className="flex items-center gap-1.5 sm:gap-2 bg-slate-100/90 hover:bg-slate-200/80 border border-slate-200 text-slate-600 px-2 sm:px-3 py-1.5 rounded-xl text-xs transition-colors shadow-xs group w-24 xs:w-36 sm:w-64 md:w-72 shrink-0"
              >
                <Search className="w-4 h-4 text-slate-400 group-hover:text-primary transition-colors shrink-0" />
                <span className="truncate flex-1 text-right text-slate-500 text-[11px] sm:text-xs">بحث شامل...</span>
                <kbd className="hidden md:inline-block bg-white border border-slate-300 rounded px-1.5 py-0.5 text-[10px] font-mono text-slate-500 shadow-xs">
                  Ctrl+K
                </kbd>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {/* Branch Switcher Pill */}
            <div className="hidden xs:flex items-center gap-1 sm:gap-1.5 bg-blue-50 border border-blue-200 text-blue-900 px-2 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-semibold max-w-[95px] sm:max-w-[160px] md:max-w-none truncate">
              <Building2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="truncate">{settings?.businessName || "الرئيسي"}</span>
            </div>

            {/* Quick Reports Link */}
            {isPathAllowedForUser(user, "/travel-reports") && (
              <Link
                href="/travel-reports"
                onMouseEnter={() => prefetchRoute("/travel-reports")}
                onFocus={() => prefetchRoute("/travel-reports")}
              >
                <div className="hidden md:flex items-center gap-1 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer">
                  <BarChart3 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>التقارير</span>
                </div>
              </Link>
            )}

            {/* Quick Brochures Link */}
            {isModuleAllowed(user, "sys_help") && (
              <Link
                href="/brochures"
                onMouseEnter={() => prefetchRoute("/brochures")}
                onFocus={() => prefetchRoute("/brochures")}
              >
                <div className="hidden md:flex items-center gap-1 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer shadow-2xs">
                  <Image className="w-3.5 h-3.5 text-amber-600" />
                  <span>🎨 البرشورات</span>
                </div>
              </Link>
            )}

            {/* Quick Developer Licenses Link */}
            {isDeveloper && (
              <Link
                href="/licenses"
                onMouseEnter={() => prefetchRoute("/licenses")}
                onFocus={() => prefetchRoute("/licenses")}
              >
                <div className="flex items-center gap-1 bg-purple-50 hover:bg-purple-100 border border-purple-300 text-purple-900 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer shadow-2xs" title="إدارة التراخيص">
                  <KeyRound className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                  <span className="hidden sm:inline">إدارة التراخيص</span>
                </div>
              </Link>
            )}

            {/* Hybrid Cloud + Local Sync Indicator Link */}
            {isPathAllowedForUser(user, "/sync-center") && (
              <Link
                href="/sync-center"
                onMouseEnter={() => prefetchRoute("/sync-center")}
                onFocus={() => prefetchRoute("/sync-center")}
              >
                <div
                  className={cn(
                    "flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer",
                    syncIndicator?.status === "Conflict Detected" || (syncIndicator?.unresolvedConflictsCount || 0) > 0
                      ? "bg-orange-50 border-orange-300 text-orange-800"
                      : syncIndicator?.status === "Offline"
                      ? "bg-slate-100 border-slate-300 text-slate-700"
                      : (syncIndicator?.pendingUploadsCount || 0) > 0
                      ? "bg-amber-50 border-amber-300 text-amber-800"
                      : "bg-sky-50 border-sky-200 text-sky-900 hover:bg-sky-100"
                  )}
                  title="مركز المزامنة السحابية والمحلية"
                >
                  <RefreshCw className={cn("w-3.5 h-3.5", syncIndicator?.status === "Syncing" && "animate-spin")} />
                  <span className="hidden sm:inline">
                    {syncIndicator?.status === "Offline"
                      ? "غير متصل"
                      : (syncIndicator?.unresolvedConflictsCount || 0) > 0
                      ? `تضارب (${syncIndicator?.unresolvedConflictsCount})`
                      : (syncIndicator?.pendingUploadsCount || 0) > 0
                      ? `معلق (${syncIndicator?.pendingUploadsCount})`
                      : syncIndicator?.mode === "local"
                      ? "متزامن (محلي)"
                      : "سحابي متصل"}
                  </span>
                </div>
              </Link>
            )}

            {/* Business Day Badge */}
            <BusinessDayBadge />

            {/* Notification Bell */}
            {canViewWebsiteNotifications && (
            <div className="relative" ref={notifRef}>
              {(() => {
                const hasUrgentWa = ((notifData?.embassyMessagesCount || 0) + (notifData?.supplierMessagesCount || 0)) > 0;
                const totalPendingCount = notifData?.pendingCount || 0;
                const filteredItems = (notifData?.items || []).filter((item) => {
                  if (notifFilter === "all") return true;
                  if (notifFilter === "embassy") return item.entityType === "embassy_message";
                  if (notifFilter === "supplier") return item.entityType === "supplier_message";
                  if (notifFilter === "whatsapp") return item.entityType === "whatsapp_message" || item.entityType === "embassy_message" || item.entityType === "supplier_message";
                  if (notifFilter === "bookings") return item.entityType === "website_booking" || item.entityType === "website_inquiry";
                  return true;
                });

                return (
                  <>
                    <button
                      type="button"
                      onClick={() => setNotifOpen((v) => !v)}
                      className={cn(
                        "relative p-2 rounded-xl transition-all cursor-pointer flex items-center justify-center",
                        hasUrgentWa
                          ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 ring-2 ring-emerald-500/50 shadow-sm"
                          : "text-slate-600 hover:text-primary hover:bg-slate-100"
                      )}
                      title={hasUrgentWa ? "تنبيه: رسائل واردة جديدة من السفارات أو الموردين المعتمدين!" : "التنبيهات والإشعارات والرسائل الواردة"}
                      aria-label="الإشعارات"
                    >
                      <Bell className={cn("w-4 h-4", hasUrgentWa && "animate-bounce text-emerald-600")} />

                      {/* Urgent Inbound Pulsing Ping Beacon */}
                      {hasUrgentWa && (
                        <span className="absolute -top-1 -left-1 flex h-3 w-3">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500 border border-white"></span>
                        </span>
                      )}

                      {/* Notification Count Badge */}
                      {totalPendingCount > 0 && (
                        <span
                          className={cn(
                            "absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 text-white text-[10px] font-black rounded-full flex items-center justify-center shadow-xs tabular-nums border border-white",
                            hasUrgentWa ? "bg-emerald-600 animate-pulse" : "bg-red-600"
                          )}
                        >
                          {totalPendingCount > 99 ? "99+" : totalPendingCount}
                        </span>
                      )}
                    </button>

                    {notifOpen && (
                      <div
                        dir="rtl"
                        className="absolute left-0 mt-2 w-[92vw] sm:w-[450px] max-w-[480px] bg-white border border-slate-200 rounded-2xl shadow-2xl z-50 overflow-hidden text-slate-800 animate-in fade-in zoom-in-95 duration-150"
                      >
                        {/* Dropdown Header */}
                        <div className="p-3.5 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex items-center justify-between gap-2 border-b border-slate-700">
                          <div className="flex items-center gap-2">
                            <div className={cn(
                              "w-8 h-8 rounded-xl flex items-center justify-center shadow-xs",
                              hasUrgentWa ? "bg-emerald-500 text-white animate-pulse" : "bg-blue-600 text-white"
                            )}>
                              <Bell className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="text-xs font-black text-white flex items-center gap-1.5">
                                <span>مركز التنبيهات ورسائل الواتساب</span>
                                {totalPendingCount > 0 && (
                                  <span className={cn(
                                    "text-[10px] px-2 py-0.2 rounded-full font-black",
                                    hasUrgentWa ? "bg-emerald-500 text-white" : "bg-red-500 text-white"
                                  )}>
                                    {totalPendingCount} معلق
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-300 mt-0.5">
                                {hasUrgentWa ? "💬 توجد رسائل واردة من السفارات أو المكاتب المعتمدة" : "متابعة رسائل الواتساب، السفارات، وحجوزات الموقع"}
                              </p>
                            </div>
                          </div>

                          {totalPendingCount > 0 && (
                            <button
                              type="button"
                              onClick={handleMarkAllNotificationsRead}
                              className="text-[10px] font-black text-amber-300 hover:text-amber-200 bg-white/10 hover:bg-white/20 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                              title="تحديد كافة التنبيهات كمقروءة"
                            >
                              <CheckCheck className="w-3.5 h-3.5 text-amber-300" />
                              <span>قراءة الكل</span>
                            </button>
                          )}
                        </div>

                        {/* Filter Tabs Strip */}
                        <div className="p-2 bg-slate-100 border-b border-slate-200 flex items-center gap-1 overflow-x-auto scrollbar-none text-[11px]">
                          <button
                            type="button"
                            onClick={() => setNotifFilter("all")}
                            className={cn(
                              "px-2.5 py-1 rounded-lg font-bold transition-all shrink-0 cursor-pointer",
                              notifFilter === "all"
                                ? "bg-white text-slate-950 shadow-xs border border-slate-300 font-black"
                                : "text-slate-600 hover:text-slate-900"
                            )}
                          >
                            الكل ({totalPendingCount})
                          </button>

                          <button
                            type="button"
                            onClick={() => setNotifFilter("embassy")}
                            className={cn(
                              "px-2.5 py-1 rounded-lg font-bold transition-all shrink-0 flex items-center gap-1 cursor-pointer",
                              notifFilter === "embassy"
                                ? "bg-indigo-600 text-white shadow-xs font-black"
                                : "text-indigo-900 bg-indigo-50 hover:bg-indigo-100"
                            )}
                          >
                            <span>السفارات 🏛️</span>
                            {(notifData?.embassyMessagesCount || 0) > 0 && (
                              <span className="bg-white/20 text-white px-1.5 py-0.2 rounded-full text-[9px] font-black">
                                {notifData?.embassyMessagesCount}
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setNotifFilter("supplier")}
                            className={cn(
                              "px-2.5 py-1 rounded-lg font-bold transition-all shrink-0 flex items-center gap-1 cursor-pointer",
                              notifFilter === "supplier"
                                ? "bg-amber-600 text-white shadow-xs font-black"
                                : "text-amber-900 bg-amber-50 hover:bg-amber-100"
                            )}
                          >
                            <span>الموردين 🏢</span>
                            {(notifData?.supplierMessagesCount || 0) > 0 && (
                              <span className="bg-white/20 text-white px-1.5 py-0.2 rounded-full text-[9px] font-black">
                                {notifData?.supplierMessagesCount}
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setNotifFilter("whatsapp")}
                            className={cn(
                              "px-2.5 py-1 rounded-lg font-bold transition-all shrink-0 flex items-center gap-1 cursor-pointer",
                              notifFilter === "whatsapp"
                                ? "bg-emerald-600 text-white shadow-xs font-black"
                                : "text-emerald-900 bg-emerald-50 hover:bg-emerald-100"
                            )}
                          >
                            <span>الواتساب 💬</span>
                            {(notifData?.whatsappMessagesCount || 0) > 0 && (
                              <span className="bg-white/20 text-white px-1.5 py-0.2 rounded-full text-[9px] font-black">
                                {notifData?.whatsappMessagesCount}
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setNotifFilter("bookings")}
                            className={cn(
                              "px-2.5 py-1 rounded-lg font-bold transition-all shrink-0 flex items-center gap-1 cursor-pointer",
                              notifFilter === "bookings"
                                ? "bg-blue-600 text-white shadow-xs font-black"
                                : "text-blue-900 bg-blue-50 hover:bg-blue-100"
                            )}
                          >
                            <span>الحجوزات 🎫</span>
                            {((notifData?.bookingsCount || 0) + (notifData?.inquiriesCount || 0)) > 0 && (
                              <span className="bg-white/20 text-white px-1.5 py-0.2 rounded-full text-[9px] font-black">
                                {(notifData?.bookingsCount || 0) + (notifData?.inquiriesCount || 0)}
                              </span>
                            )}
                          </button>
                        </div>

                        {/* Notifications List */}
                        <div className="max-h-84 overflow-y-auto divide-y divide-slate-100 p-1">
                          {filteredItems.length === 0 ? (
                            <div className="p-8 text-center text-xs text-slate-500 font-medium space-y-2">
                              <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center">
                                <Check className="w-5 h-5" />
                              </div>
                              <p className="font-bold text-slate-700">لا توجد رسائل أو تنبيهات معلقة حالياً</p>
                              <p className="text-[11px] text-slate-400">
                                {notifFilter === "embassy"
                                  ? "لم تصل أي رسائل جديدة من السفارات أو القنصليات"
                                  : notifFilter === "supplier"
                                  ? "لم تصل أي رسائل جديدة من الموردين أو المكاتب المعتمدة"
                                  : notifFilter === "whatsapp"
                                  ? "كافة رسائل الواتساب تمت قراءتها والرد عليها"
                                  : "كافة الطلبات والمعاملات تمت معالجتها بالكامل"}
                              </p>
                            </div>
                          ) : (
                            filteredItems.map((item) => {
                              const isEmbassy = item.entityType === "embassy_message";
                              const isSupplier = item.entityType === "supplier_message";
                              const isWaGeneral = item.entityType === "whatsapp_message";
                              const isBooking = item.entityType === "website_booking";
                              const isWaMsg = isEmbassy || isSupplier || isWaGeneral;

                              return (
                                <div
                                  key={item.id}
                                  onClick={() => handleMarkNotificationRead(item)}
                                  className={cn(
                                    "p-3 rounded-xl transition-all flex items-start gap-3 cursor-pointer group my-1 border",
                                    isEmbassy
                                      ? "bg-indigo-50/70 hover:bg-indigo-100/80 border-indigo-200/80"
                                      : isSupplier
                                      ? "bg-amber-50/70 hover:bg-amber-100/80 border-amber-200/80"
                                      : isWaGeneral
                                      ? "bg-emerald-50/70 hover:bg-emerald-100/80 border-emerald-200/80"
                                      : "bg-white hover:bg-blue-50/70 border-slate-200"
                                  )}
                                >
                                  {/* Icon */}
                                  <div
                                    className={cn(
                                      "w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 shadow-xs",
                                      isEmbassy
                                        ? "bg-indigo-600 text-white"
                                        : isSupplier
                                        ? "bg-amber-600 text-white"
                                        : isWaGeneral
                                        ? "bg-emerald-600 text-white"
                                        : isBooking
                                        ? "bg-blue-600 text-white"
                                        : "bg-purple-600 text-white"
                                    )}
                                  >
                                    {isEmbassy ? (
                                      <Landmark className="w-4 h-4" />
                                    ) : isSupplier ? (
                                      <Building2 className="w-4 h-4" />
                                    ) : isWaGeneral ? (
                                      <MessageSquare className="w-4 h-4" />
                                    ) : isBooking ? (
                                      <Ticket className="w-4 h-4" />
                                    ) : (
                                      <HelpCircle className="w-4 h-4" />
                                    )}
                                  </div>

                                  {/* Content */}
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span
                                        className={cn(
                                          "text-[9px] font-black px-1.5 py-0.2 rounded-md border",
                                          isEmbassy
                                            ? "bg-indigo-100 text-indigo-900 border-indigo-300"
                                            : isSupplier
                                            ? "bg-amber-100 text-amber-900 border-amber-300"
                                            : isWaGeneral
                                            ? "bg-emerald-100 text-emerald-900 border-emerald-300"
                                            : "bg-slate-100 text-slate-700 border-slate-300"
                                        )}
                                      >
                                        {isEmbassy
                                          ? "سفارة / قنصلية 🏛️"
                                          : isSupplier
                                          ? "مورد / مكتب معتمد 🏢"
                                          : isWaGeneral
                                          ? "رسالة واتساب 💬"
                                          : isBooking
                                          ? "حجز موقع 🎫"
                                          : "استفسار موقع ❓"}
                                      </span>

                                      {item.contactName && isWaMsg && (
                                        <span className="text-xs font-black text-slate-900 truncate">
                                          {item.contactName}
                                        </span>
                                      )}
                                    </div>

                                    <div className="text-xs font-bold text-slate-900 mt-1 line-clamp-1">
                                      {item.title}
                                    </div>

                                    <div className="text-[11px] text-slate-600 mt-0.5 line-clamp-2 leading-relaxed bg-white/70 p-1.5 rounded-lg border border-slate-200/60 font-medium">
                                      {item.subtitle}
                                    </div>

                                    {item.createdAt && (
                                      <div className="text-[10px] text-slate-400 mt-1 font-mono flex items-center justify-between">
                                        <span>{item.createdAt}</span>
                                        {item.phone && (
                                          <span className="font-mono text-slate-500" dir="ltr">
                                            +{item.phone}
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  {/* Action CTA Button */}
                                  <div className="shrink-0 flex flex-col items-end justify-center self-center">
                                    <button
                                      type="button"
                                      className={cn(
                                        "text-[10px] font-black px-2.5 py-1.5 rounded-xl shadow-xs transition-transform group-hover:scale-105 cursor-pointer whitespace-nowrap",
                                        isWaMsg
                                          ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                                          : "bg-blue-600 hover:bg-blue-700 text-white"
                                      )}
                                    >
                                      {isWaMsg ? "رد ومحادثة 💬" : "مراجعة 🎫"}
                                    </button>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>

                        {/* Dropdown Bottom Bar */}
                        <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              setLocation("/travel-notifications-hub?tab=whatsapp_chat");
                              if (typeof window !== "undefined") {
                                window.dispatchEvent(
                                  new CustomEvent("omnifly:notification-navigate", {
                                    detail: { href: "/travel-notifications-hub?tab=whatsapp_chat" },
                                  })
                                );
                              }
                            }}
                            className="w-full sm:w-auto flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs px-3.5 py-2 rounded-xl shadow-sm transition-colors cursor-pointer"
                          >
                            <MessageSquare className="w-4 h-4 text-emerald-100" />
                            <span>محادثات واتساب المباشرة (4WhatsApp Workspace)</span>
                          </button>

                          <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setNotifOpen(false);
                                setLocation("/website-management?tab=bookings");
                              }}
                              className="text-blue-700 hover:underline font-bold text-[11px] cursor-pointer"
                            >
                              حجوزات الموقع
                            </button>
                            <span className="text-slate-300">|</span>
                            <button
                              type="button"
                              onClick={() => setNotifOpen(false)}
                              className="text-slate-600 hover:text-slate-900 font-bold text-[11px] cursor-pointer"
                            >
                              إغلاق
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
            )}

            {/* Quick Header Logout Button */}
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1 bg-red-50 hover:bg-red-100 text-red-700 hover:text-red-800 border border-red-200 px-2 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer shadow-2xs"
              title="تسجيل الخروج من النظام"
            >
              <LogOut className="w-3.5 h-3.5 text-red-600" />
              <span className="hidden xs:inline">خروج</span>
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto overflow-x-hidden p-2.5 sm:p-5 md:p-6 pb-20 lg:pb-6">
          {children}
        </div>
      </main>

      {/* Mobile Bottom Dock Bar */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-950/95 backdrop-blur-xl border-t border-slate-800 text-slate-200 h-16 flex items-center justify-around px-2 shadow-2xl dir-rtl">
        <Link href={getDefaultLandingRoute(user)} onPointerDown={() => prefetchRoute(getDefaultLandingRoute(user))} onClick={() => setMobileOpen(false)}>
          <div className={cn("flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold px-2 py-1 rounded-xl transition-colors", location === "/dashboard" || location === "/website-management" ? "text-amber-400 font-black" : "text-slate-400 hover:text-slate-200")}>
            <LayoutDashboard className="w-5 h-5" />
            <span>الرئيسية</span>
          </div>
        </Link>
        {isPathAllowedForUser(user, "/travel-operations") && (
          <Link href="/travel-operations" onPointerDown={() => prefetchRoute("/travel-operations")} onClick={() => setMobileOpen(false)}>
            <div className={cn("flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold px-2 py-1 rounded-xl transition-colors", location === "/travel-operations" ? "text-amber-400 font-black" : "text-slate-400 hover:text-slate-200")}>
              <Plane className="w-5 h-5" />
              <span>العمليات</span>
            </div>
          </Link>
        )}
        {isPathAllowedForUser(user, "/travel-wizard") && (
          <Link href="/travel-wizard" onPointerDown={() => prefetchRoute("/travel-wizard")} onClick={() => setMobileOpen(false)}>
            <div className={cn("flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold px-2 py-1 rounded-xl transition-colors", location === "/travel-wizard" ? "text-amber-400 font-black" : "text-slate-400 hover:text-slate-200")}>
              <Sparkles className="w-5 h-5" />
              <span>حجز سريع</span>
            </div>
          </Link>
        )}
        {isPathAllowedForUser(user, "/customers") && (
          <Link href="/customers" onPointerDown={() => prefetchRoute("/customers")} onClick={() => setMobileOpen(false)}>
            <div className={cn("flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold px-2 py-1 rounded-xl transition-colors", location === "/customers" ? "text-amber-400 font-black" : "text-slate-400 hover:text-slate-200")}>
              <Users className="w-5 h-5" />
              <span>العملاء</span>
            </div>
          </Link>
        )}
        {isPathAllowedForUser(user, "/website-management") && !isPathAllowedForUser(user, "/travel-operations") && (
          <Link href="/website-management" onPointerDown={() => prefetchRoute("/website-management")} onClick={() => setMobileOpen(false)}>
            <div className={cn("flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold px-2 py-1 rounded-xl transition-colors", location === "/website-management" ? "text-amber-400 font-black" : "text-slate-400 hover:text-slate-200")}>
              <Globe className="w-5 h-5" />
              <span>الموقع</span>
            </div>
          </Link>
        )}
        <button onClick={() => setMobileOpen(true)} className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold px-2 py-1 rounded-xl text-amber-400 hover:text-amber-300">
          <Menu className="w-5 h-5 text-amber-400" />
          <span>الأنظمة</span>
        </button>
      </div>

      {/* Change Password Modal */}
      {changePasswordOpen && (
        <div className="fixed inset-0 z-[9999] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 dir-rtl">
          <div className="bg-slate-900 border border-slate-700 text-white rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-red-600/20 text-red-500 flex items-center justify-center border border-red-500/30">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">تغيير كلمة السر</h3>
                  <p className="text-[11px] text-slate-400">تحديث كلمة المرور الخاصة بحسابك في النظام</p>
                </div>
              </div>
              <button 
                onClick={() => { setChangePasswordOpen(false); setPwdError(null); setPwdSuccess(null); }}
                className="text-slate-400 hover:text-white p-1 rounded-xl hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {pwdError && (
              <div className="p-3 bg-red-500/15 border border-red-500/30 text-red-400 rounded-xl text-xs font-bold">
                {pwdError}
              </div>
            )}

            {pwdSuccess && (
              <div className="p-3 bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 rounded-xl text-xs font-bold">
                {pwdSuccess}
              </div>
            )}

            <form onSubmit={handleChangePasswordSubmit} className="space-y-3 pt-1">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">كلمة المرور الحالية</label>
                <input
                  type="password"
                  required
                  value={pwdForm.currentPassword}
                  onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500"
                  placeholder="أدخل كلمة المرور الحالية"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">كلمة المرور الجديدة</label>
                <input
                  type="password"
                  required
                  value={pwdForm.newPassword}
                  onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500"
                  placeholder="أدخل كلمة المرور الجديدة"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">تأكيد كلمة المرور الجديدة</label>
                <input
                  type="password"
                  required
                  value={pwdForm.confirmPassword}
                  onChange={(e) => setPwdForm({ ...pwdForm, confirmPassword: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500"
                  placeholder="أعد إدخال كلمة المرور الجديدة"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setChangePasswordOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={pwdLoading}
                  className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl transition-colors shadow-md disabled:opacity-50"
                >
                  {pwdLoading ? "جاري الحفظ..." : "حفظ كلمة السر الجديدة"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Global License Kill Switch Lock Overlay */}
      {licenseBlockedReason && !isDeveloper && (
        <div className="fixed inset-0 z-[99999] bg-slate-950/95 backdrop-blur-xl flex items-center justify-center p-4">
          <div className="bg-slate-900 border-2 border-red-500/50 text-white rounded-3xl p-6 sm:p-8 max-w-lg w-full text-center space-y-5 shadow-2xl animate-in fade-in zoom-in-95 duration-300 dir-rtl max-h-[95vh] overflow-y-auto custom-scrollbar">
            <div className="w-16 h-16 sm:w-20 sm:h-20 bg-red-500/20 text-red-500 border-2 border-red-500/40 rounded-2xl flex items-center justify-center mx-auto shadow-inner">
              <Lock className="w-8 h-8 sm:w-10 sm:h-10 animate-bounce" />
            </div>

            <div className="space-y-2">
              <span className="px-3 py-1 bg-red-500/20 text-red-400 border border-red-500/30 text-[11px] font-black rounded-full uppercase tracking-widest inline-block">
                توقف النظام بالكامل 🔒
              </span>
              <h2 className="text-xl sm:text-2xl font-black text-white pt-1">تم تجميد وإيقاف عمل النظام</h2>
              <p className="text-xs sm:text-sm text-slate-200 bg-slate-800/90 p-3.5 rounded-xl border border-slate-700 leading-relaxed font-semibold">
                {licenseBlockedReason}
              </p>
            </div>

            {/* Hardware ID Display & Copy */}
            {deviceHwid && (
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2 text-right">
                <div className="space-y-0.5">
                  <div className="text-[10px] text-slate-400 flex items-center gap-1 font-bold">
                    <Fingerprint className="w-3.5 h-3.5 text-amber-400" />
                    بصمة هذا الجهاز للترخيص:
                  </div>
                  <div className="font-mono text-xs font-black text-amber-300 dir-ltr">{deviceHwid}</div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyHwid}
                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold flex items-center gap-1 border border-slate-700 transition-colors"
                  title="نسخ بصمة الجهاز"
                >
                  {copiedHwid ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedHwid ? "تم النسخ" : "نسخ البصمة"}</span>
                </button>
              </div>
            )}

            {/* Instant Encrypted Code Activation inside Lock Screen */}
            <form onSubmit={handleLockActivateCode} className="bg-slate-950/90 border border-emerald-500/40 rounded-2xl p-4 text-right space-y-2.5">
              <div className="text-xs font-black text-emerald-400 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Key className="w-4 h-4" />
                  تفعيل فوري بكود الترخيص الرقمي المشفر:
                </span>
              </div>
              {lockActivationError && (
                <div className="text-[11px] bg-red-500/20 border border-red-500/50 text-red-300 p-2 rounded-lg font-bold">
                  {lockActivationError}
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={lockActivationCode}
                  onChange={(e) => setLockActivationCode(e.target.value)}
                  placeholder="ألصق كود الترخيص المشفر OMNI-LIC... أو ACT-..."
                  className="flex-1 bg-slate-900 border border-slate-700 text-white rounded-lg px-3 py-2 text-xs font-mono font-bold text-center focus:border-emerald-400 outline-none dir-ltr"
                />
                <button
                  type="submit"
                  disabled={!lockActivationCode.trim() || lockActivating}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-lg shadow-md transition-colors disabled:opacity-50 shrink-0"
                >
                  {lockActivating ? "جاري التفعيل..." : "اعتماد وتفعيل"}
                </button>
              </div>
            </form>

            {/* Main Action: Go to Login for Developer */}
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={handleGoToLogin}
                className="w-full py-3 px-4 bg-gradient-to-r from-blue-700 to-indigo-800 hover:from-blue-600 hover:to-indigo-700 text-white font-black text-sm rounded-xl shadow-lg border border-blue-500/50 flex items-center justify-center gap-2 transition-all hover:scale-[1.01]"
              >
                <LogIn className="w-4 h-4" />
                <span>الانتقال إلى واجهة تسجيل الدخول (دخول المطور)</span>
              </button>

              <button
                type="button"
                onClick={() => setDevLoginOpen(!devLoginOpen)}
                className="w-full py-2 px-3 bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-xs rounded-xl border border-amber-500/30 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Key className="w-3.5 h-3.5" />
                <span>{devLoginOpen ? "إخفاء نموذج دخول المطور السريع" : "تسجيل دخول المطور المباشر لفك التجميد والترخيص ⚡"}</span>
              </button>
            </div>

            {/* Quick Developer Login Form */}
            {devLoginOpen && (
              <form onSubmit={handleQuickDevLogin} className="bg-slate-950/90 border border-amber-500/40 rounded-2xl p-4 text-right space-y-3 animate-in fade-in duration-200">
                <div className="text-xs font-black text-amber-400 flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-amber-400" />
                  تسجيل دخول مطور النظام الفوري:
                </div>

                {devError && (
                  <div className="text-[11px] bg-red-500/20 border border-red-500/50 text-red-300 p-2 rounded-lg font-bold">
                    {devError}
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-[11px] text-slate-300 font-bold">اسم مستخدم المطور:</label>
                  <input
                    type="text"
                    value={devUser}
                    onChange={(e) => setDevUser(e.target.value)}
                    required
                    className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg px-3 py-1.5 text-xs font-bold text-right focus:border-amber-400 outline-none"
                    placeholder="developer"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-slate-300 font-bold">كلمة مرور المطور:</label>
                  <input
                    type="password"
                    value={devPass}
                    onChange={(e) => setDevPass(e.target.value)}
                    required
                    className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg px-3 py-1.5 text-xs font-bold text-right focus:border-amber-400 outline-none"
                    placeholder="••••••••"
                  />
                </div>

                <button
                  type="submit"
                  disabled={devLoading}
                  className="w-full py-2 bg-amber-600 hover:bg-amber-500 text-slate-950 font-black text-xs rounded-lg shadow-md transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5 mt-1"
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>{devLoading ? "جاري التحقق والاعتماد..." : "فك القفل والانتقال لإدارة التراخيص"}</span>
                </button>
              </form>
            )}

            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-xs text-amber-300 space-y-1 text-right">
              <p className="font-bold flex items-center gap-1.5 text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                تنبيه هام من إدارة النظام (إتقان سوفت):
              </p>
              <p className="text-slate-300 leading-relaxed text-[11px]">
                تم قفل النظام لحماية التراخيص. لا يمكن للمستخدمين استخدام الشاشات إلا بعد قيام مطور/مالك النظام بتسجيل الدخول واعتماد ترخيص جديد للجهاز.
              </p>
            </div>

            <div className="pt-1">
              <div className="text-xs text-slate-400 font-mono flex items-center justify-center gap-2">
                <span>للدعم الفني وتحديث التراخيص:</span>
                <a href="tel:777146387" className="text-amber-400 hover:underline font-bold dir-ltr inline-block">777146387</a>
              </div>
            </div>
          </div>
        </div>
      )}

      {lockSuccessModalData && (
        <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-md flex items-center justify-center z-[99999] p-4 font-sans" dir="rtl">
          <div className="bg-white rounded-3xl border-4 border-emerald-500 shadow-2xl max-w-lg w-full overflow-hidden transform animate-in fade-in-50 zoom-in-95 duration-200 text-right">
            <div className="bg-gradient-to-r from-emerald-600 via-teal-600 to-slate-900 text-white p-6 flex items-center gap-4">
              <div className="p-3 bg-white/20 rounded-2xl shadow-inner animate-bounce">
                <Shield className="w-10 h-10 text-yellow-300" />
              </div>
              <div>
                <h3 className="text-xl font-black">ألف مبروك تم الترخيص! 🎉✅</h3>
                <p className="text-xs text-white/95 font-bold mt-1">
                  قم بتسجيل الدخول للنظام باسم المستخدم <span className="font-mono bg-white/20 px-1.5 py-0.5 rounded text-yellow-200">admin</span> وكلمة السر <span className="font-mono bg-white/20 px-1.5 py-0.5 rounded text-yellow-200">admin123</span>
                </p>
              </div>
            </div>
            <div className="p-6 space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl space-y-2 text-xs font-bold text-slate-700">
                <div className="flex justify-between">
                  <span>المنشأة المرخص لها:</span>
                  <span className="font-black text-slate-900">{lockSuccessModalData.clientName}</span>
                </div>
                <div className="flex justify-between border-t border-emerald-100 pt-1.5">
                  <span>تاريخ انتهاء الترخيص:</span>
                  <span className="font-mono font-black text-emerald-800">{lockSuccessModalData.expiresAt}</span>
                </div>
                <div className="flex justify-between border-t border-emerald-100 pt-1.5">
                  <span>عدد الأجهزة المسموح بها:</span>
                  <span className="font-black text-emerald-800">{lockSuccessModalData.devicesLimit} أجهزة</span>
                </div>
                <div className="flex justify-between border-t border-emerald-100 pt-1.5">
                  <span>بصمة الجهاز المعتمد:</span>
                  <span className="font-mono font-black text-slate-900 dir-ltr">{lockSuccessModalData.deviceId}</span>
                </div>
              </div>
              <div className="bg-slate-900 text-white p-4 rounded-2xl border border-slate-800 text-center space-y-2">
                <div className="text-xs font-black text-yellow-400">بيانات تسجيل الدخول الافتراضية للنظام:</div>
                <div className="grid grid-cols-2 gap-3 bg-slate-950 p-3 rounded-xl border border-slate-800">
                  <div>
                    <span className="text-[11px] text-slate-400 block">اسم المستخدم</span>
                    <span className="font-mono text-sm font-black text-yellow-300">admin</span>
                  </div>
                  <div className="border-r border-slate-800">
                    <span className="text-[11px] text-slate-400 block">كلمة السر</span>
                    <span className="font-mono text-sm font-black text-yellow-300">admin123</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="bg-slate-50 px-6 py-4 flex justify-end border-t">
              <button
                type="button"
                onClick={() => setLockSuccessModalData(null)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs px-6 py-2.5 rounded-xl shadow"
              >
                حسناً، متابعة استخدام النظام 🚀
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
