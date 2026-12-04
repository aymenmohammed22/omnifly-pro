import { useMemo, useState } from "react";
import { AdminLayout } from "@/components/admin-layout";
import {
  useGetUsers,
  useCreateUser,
  useUpdateUser,
  useDeleteUser,
  getGetUsersQueryKey,
  apiRequest,
  type User,
} from "@workspace/api-client-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Plus,
  Edit,
  Trash2,
  Shield,
  Building2,
  KeyRound,
  CheckSquare,
  Square,
  ChevronDown,
  ChevronUp,
  Search,
  Lock,
  Unlock,
  UserCheck,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/components/auth-provider";
import {
  SYSTEM_MODULES_META,
  ALL_MODULE_IDS,
  isFullAdminUser,
  getEffectiveAllowedModules,
} from "@/lib/permissions";

const ROLES = [
  { value: "admin", label: "مدير عام (صلاحيات شاملة)", adminOnly: true },
  { value: "branch_manager", label: "مدير فرع", adminOnly: true },
  { value: "accountant", label: "محاسب مالي" },
  { value: "branch_accountant", label: "محاسب فرع" },
  { value: "cashier", label: "كاشير / أمين صندوق" },
  { value: "sales", label: "موظف مبيعات وحجوزات سياحية" },
  { value: "gds_spec", label: "أخصائي أنظمة GDS وإصدار التذاكر" },
  { value: "purchasing", label: "مسؤول مشتريات الخدمات والموردين" },
  { value: "hr", label: "موظف شؤون الموظفين" },
  { value: "website_manager", label: "مدير الموقع الإلكتروني فقط" },
  { value: "branch_website_manager", label: "مسؤول موقع فرع محدد" },
  { value: "inventory", label: "أمين مخزن / متابعة خدمات" },
];

type PermItem = {
  key: keyof PermissionFlags;
  label: string;
  desc: string;
};

type PermGroup = {
  id: string;
  moduleId: string;
  title: string;
  color: string;
  items: PermItem[];
};

interface PermissionFlags {
  can_discount: boolean;
  perm_approve: boolean;
  perm_export: boolean;
  perm_audit: boolean;
  perm_create_invoice: boolean;
  perm_edit_invoice: boolean;
  perm_cancel_invoice: boolean;
  perm_return: boolean;
  perm_view_prices: boolean;
  perm_view_profits: boolean;
  perm_edit_stock: boolean;
  perm_stocktake: boolean;
  perm_edit_entries: boolean;
  perm_close_periods: boolean;
  perm_view_salaries: boolean;
  perm_accounting_payment: boolean;
  perm_accounting_receipt: boolean;
  perm_accounting_journal: boolean;
  perm_accounting_safes: boolean;
  perm_safes_manage: boolean;
  perm_safes_operate: boolean;
  perm_accounting_reports: boolean;
  perm_website_identity: boolean;
  perm_website_pages: boolean;
  perm_website_promos: boolean;
  perm_travel_customers: boolean;
  perm_travel_branches: boolean;
  perm_travel_tasks: boolean;
  perm_services_flights: boolean;
  perm_services_hotels: boolean;
  perm_services_visas_buses: boolean;
  perm_services_packages: boolean;
  perm_sales_invoices: boolean;
  perm_sales_quotes: boolean;
  perm_sales_commissions: boolean;
  perm_sales_reports: boolean;
  perm_purchases_requests: boolean;
  perm_purchases_invoices: boolean;
  perm_purchases_payments: boolean;
  perm_hr_employees: boolean;
  perm_hr_attendance: boolean;
  perm_hr_salaries: boolean;
  perm_hr_loans: boolean;
  perm_admin_users: boolean;
  perm_admin_backup: boolean;
  perm_admin_settings: boolean;
}

const PERMISSION_GROUPS: PermGroup[] = [
  {
    id: "grp_accounting",
    moduleId: "sys_accounting",
    title: "نظام الحسابات العامة والقيود",
    color: "border-emerald-200 bg-emerald-50/40",
    items: [
      { key: "perm_accounting_receipt", label: "سندات القبض", desc: "إنشاء وتحصيل سندات القبض من العملاء" },
      { key: "perm_accounting_payment", label: "سندات الصرف والمصروفات", desc: "إصدار سندات الصرف وتسجيل المصروفات النقدية" },
      { key: "perm_accounting_journal", label: "القيود اليومية وشجرة الحسابات", desc: "القيود اليدوية، الدليل المحاسبي، الأصول ومراكز التكلفة" },
      { key: "perm_accounting_safes", label: "شاشة الصناديق وتقارير الخزينة", desc: "فتح شاشة الصناديق وإنشاء وطباعة تقارير الصندوق المخصص" },
      { key: "perm_safes_manage", label: "إضافة وتعديل وحذف الصناديق واعتماد الإغلاق", desc: "إنشاء صناديق جديدة أو تعديلها أو حذفها واعتماد الإقفالات" },
      { key: "perm_safes_operate", label: "تنفيذ حركات الخزينة (إيداع / سحب / تحويل / جرد)", desc: "السماح بالإيداع والسحب والتحويل وفتح/تسوية الصندوق" },
      { key: "perm_accounting_reports", label: "التقارير المالية وميزان المراجعة", desc: "القوائم المالية، ميزان المراجعة وكشوف الحساب" },
      { key: "perm_edit_entries", label: "تعديل وحذف القيود والسندات", desc: "تعديل أو إلغاء السندات والقيود المرحلة" },
      { key: "perm_close_periods", label: "الفترات المالية والإغلاقات", desc: "فتح وإغلاق الفترات والسنوات المالية" },
    ],
  },
  {
    id: "grp_website",
    moduleId: "sys_website",
    title: "إدارة الموقع الإلكتروني والهوية البصرية",
    color: "border-sky-200 bg-sky-50/40",
    items: [
      { key: "perm_website_identity", label: "الهوية البصرية والشعار والفروع", desc: "تغيير الألوان والشعار وبيانات التواصل وحوكمة الموقع" },
      { key: "perm_website_pages", label: "الصفحات والأقسام والمحتوى", desc: "تعديل نصوص الصفحات، الأقسام وقائمة الخدمات" },
      { key: "perm_website_promos", label: "العروض والأسعار وحجوزات الموقع", desc: "إدارة الأسعار، الباقات، الحجوزات والاستفسارات الواردة" },
    ],
  },
  {
    id: "grp_travel",
    moduleId: "sys_travel",
    title: "نظام السفريات والسياحة ERP",
    color: "border-indigo-200 bg-indigo-50/40",
    items: [
      { key: "perm_travel_tasks", label: "العمليات اليومية والحجز السريع", desc: "مركز العمليات، Wizard الحجز السريع ومتابعة المهام" },
      { key: "perm_travel_customers", label: "العملاء والمسافرون والوثائق", desc: "إدارة ملفات العملاء، الجوازات وأرشيف الوثائق" },
      { key: "perm_travel_branches", label: "إدارة الفروع والاعتمادات والرقابة", desc: "لوحة مؤشرات الإدارة، الاعتمادات وفروع السياحة" },
    ],
  },
  {
    id: "grp_services",
    moduleId: "sys_services",
    title: "خدمات وحجوزات السفر",
    color: "border-violet-200 bg-violet-50/40",
    items: [
      { key: "perm_services_flights", label: "حجوزات وتذاكر الطيران", desc: "إصدار وإدارة تذاكر الطيران وشركات الطيران والمطارات" },
      { key: "perm_services_hotels", label: "حجوزات ودليل الفنادق", desc: "حجز الغرف الفندقية وإدارة دليل الفنادق والمنتجعات" },
      { key: "perm_services_visas_buses", label: "التأشيرات والنقل البري والباصات", desc: "معاملات التأشيرات وتذاكر الباصات والنقل اللوجستي" },
      { key: "perm_services_packages", label: "الباقات السياحية والتأمين", desc: "برامج الرحلات المتكاملة والتأمين الصحي والسياحي" },
      { key: "perm_return", label: "الاسترجاع والإلغاء (Refunds)", desc: "إجراء استرجاع التذاكر أو تعديل وإعادة إصدار الرحلات" },
    ],
  },
  {
    id: "grp_sales",
    moduleId: "sys_sales",
    title: "المبيعات والفواتير السياحية",
    color: "border-amber-200 bg-amber-50/40",
    items: [
      { key: "perm_sales_invoices", label: "الفواتير والمبيعات المركزية", desc: "عرض وإدارة شاشة الفواتير والمبيعات" },
      { key: "perm_sales_quotes", label: "عروض الأسعار السياحية", desc: "إنشاء وإرسال عروض الأسعار وتحويلها لفواتير" },
      { key: "perm_sales_commissions", label: "العمولات والأرباح", desc: "متابعة عمولات المندوبين وأرباح المبيعات" },
      { key: "perm_sales_reports", label: "التقارير السياحية وكشوف الحساب", desc: "تقارير المبيعات وكشف حساب العملاء والكاشير" },
      { key: "perm_create_invoice", label: "إنشاء فواتير جديدة", desc: "السماح بإصدار فواتير بيع جديدة" },
      { key: "perm_edit_invoice", label: "تعديل الفواتير", desc: "تعديل بنود أو بيانات فواتير المبيعات" },
      { key: "perm_cancel_invoice", label: "إلغاء وحذف الفواتير", desc: "إلغاء فواتير مصدرة أو حذفها" },
      { key: "can_discount", label: "تطبيق الخصومات", desc: "منح خصومات على الفواتير والخدمات" },
      { key: "perm_view_prices", label: "عرض أسعار التكلفة", desc: "الاطلاع على سعر الشراء والتكلفة الأساسية" },
      { key: "perm_view_profits", label: "عرض هوامش الأرباح", desc: "الاطلاع على صافي ربح كل عملية أو فاتورة" },
    ],
  },
  {
    id: "grp_purchases",
    moduleId: "sys_purchases",
    title: "مشتريات الخدمات والموردين",
    color: "border-teal-200 bg-teal-50/40",
    items: [
      { key: "perm_purchases_requests", label: "طلبات الشراء وعروض الموردين", desc: "طلبات شراء الخدمات، مقارنات الأسعار وأوامر الشراء" },
      { key: "perm_purchases_invoices", label: "فواتير مشتريات الموردين", desc: "تسجيل فواتير شراء التذاكر والفنادق والموردين" },
      { key: "perm_purchases_payments", label: "سندات دفع الموردين والتسويات", desc: "سداد مستحقات الموردين والوكلاء وإدارة العقود" },
      { key: "perm_edit_stock", label: "تعديل الأرصدة والمخزون", desc: "تعديل كميات وأرصدة الخدمات والمقاعد" },
      { key: "perm_stocktake", label: "الجرد والتسويات", desc: "إجراء جرد ومطابقة الأرصدة" },
    ],
  },
  {
    id: "grp_hr",
    moduleId: "sys_hr",
    title: "نظام شؤون الموظفين والوكلاء",
    color: "border-rose-200 bg-rose-50/40",
    items: [
      { key: "perm_hr_employees", label: "بيانات الموظفين والوكلاء", desc: "إضافة وتعديل ملفات الموظفين وتكويد الإدارات" },
      { key: "perm_hr_attendance", label: "الحضور والانصراف والإجازات", desc: "تسجيل الحضور والورديات والإجازات والجزاءات" },
      { key: "perm_hr_salaries", label: "مسير الرواتب والعمولات", desc: "إعداد واعتماد وصرف مسيرات الرواتب" },
      { key: "perm_hr_loans", label: "السلف والمستحقات والعهد", desc: "إدارة سلف الموظفين والخصومات والمستحقات" },
      { key: "perm_view_salaries", label: "الاطلاع على بيانات الرواتب", desc: "مشاهدة قيم الرواتب والمكافآت" },
    ],
  },
  {
    id: "grp_admin",
    moduleId: "sys_admin",
    title: "إدارة وتهيئة النظام والأمان",
    color: "border-slate-200 bg-slate-50/60",
    items: [
      { key: "perm_admin_users", label: "إدارة المستخدمين والصلاحيات", desc: "إضافة وتعديل المستخدمين والتحكم بصلاحياتهم" },
      { key: "perm_admin_backup", label: "النسخ الاحتياطي والاستعادة", desc: "أخذ نسخ احتياطية واستعادة قاعدة البيانات" },
      { key: "perm_admin_settings", label: "إعدادات النظام والعملات والفروع", desc: "الإعدادات العامة، العملات، الفروع والطباعة والمزامنة" },
      { key: "perm_approve", label: "الاعتماد والموافقة على العمليات", desc: "اعتماد الطلبات والسندات الحساسة" },
      { key: "perm_export", label: "تصدير البيانات والتقارير", desc: "تصدير الجداول والتقارير إلى Excel و PDF" },
      { key: "perm_audit", label: "سجل التدقيق والرقابة والأمان", desc: "مراقبة سجل حركات المستخدمين وتنبيهات الأمان" },
    ],
  },
];

const ALL_PERM_KEYS = Object.keys({
  can_discount: true,
  perm_approve: true,
  perm_export: true,
  perm_audit: true,
  perm_create_invoice: true,
  perm_edit_invoice: true,
  perm_cancel_invoice: true,
  perm_return: true,
  perm_view_prices: true,
  perm_view_profits: true,
  perm_edit_stock: true,
  perm_stocktake: true,
  perm_edit_entries: true,
  perm_close_periods: true,
  perm_view_salaries: true,
  perm_accounting_payment: true,
  perm_accounting_receipt: true,
  perm_accounting_journal: true,
  perm_accounting_safes: true,
  perm_safes_manage: true,
  perm_safes_operate: true,
  perm_accounting_reports: true,
  perm_website_identity: true,
  perm_website_pages: true,
  perm_website_promos: true,
  perm_travel_customers: true,
  perm_travel_branches: true,
  perm_travel_tasks: true,
  perm_services_flights: true,
  perm_services_hotels: true,
  perm_services_visas_buses: true,
  perm_services_packages: true,
  perm_sales_invoices: true,
  perm_sales_quotes: true,
  perm_sales_commissions: true,
  perm_sales_reports: true,
  perm_purchases_requests: true,
  perm_purchases_invoices: true,
  perm_purchases_payments: true,
  perm_hr_employees: true,
  perm_hr_attendance: true,
  perm_hr_salaries: true,
  perm_hr_loans: true,
  perm_admin_users: true,
  perm_admin_backup: true,
  perm_admin_settings: true,
} satisfies Record<keyof PermissionFlags, boolean>) as Array<keyof PermissionFlags>;

function getDefaultPermsForRole(role: string, isSuper = false): PermissionFlags {
  const r = String(role || "").toLowerCase();
  const isAdmin = isSuper || r === "admin" || r === "developer" || r === "super_admin";
  const isBranchMgr = r === "branch_manager" || r === "مدير فرع";
  const isAcc = r === "accountant" || r === "branch_accountant";
  const isCashier = r === "cashier" || r === "branch_cashier";
  const isSales = r === "sales" || r === "gds_spec" || r === "branch_sales";
  const isPurch = r === "purchasing";
  const isHr = r === "hr";
  const isWeb = r === "website_manager" || r === "branch_website_manager";

  return {
    can_discount: isAdmin || isBranchMgr || isAcc || isSales,
    perm_approve: isAdmin || isBranchMgr,
    perm_export: true,
    perm_audit: isAdmin || isBranchMgr,
    perm_create_invoice: isAdmin || isBranchMgr || isAcc || isCashier || isSales,
    perm_edit_invoice: isAdmin || isBranchMgr || isAcc || isSales,
    perm_cancel_invoice: isAdmin || isBranchMgr,
    perm_return: isAdmin || isBranchMgr || isAcc || isSales,
    perm_view_prices: isAdmin || isBranchMgr || isAcc || isPurch || isSales,
    perm_view_profits: isAdmin || isBranchMgr || isAcc,
    perm_edit_stock: isAdmin || isBranchMgr || isPurch,
    perm_stocktake: isAdmin || isBranchMgr || isPurch,
    perm_edit_entries: isAdmin || isBranchMgr || isAcc,
    perm_close_periods: isAdmin || isAcc,
    perm_view_salaries: isAdmin || isBranchMgr || isHr || isAcc,
    perm_accounting_payment: isAdmin || isBranchMgr || isAcc || isCashier,
    perm_accounting_receipt: isAdmin || isBranchMgr || isAcc || isCashier,
    perm_accounting_journal: isAdmin || isBranchMgr || isAcc,
    perm_accounting_safes: isAdmin || isBranchMgr || isAcc || isCashier,
    perm_safes_manage: isAdmin || isBranchMgr || isAcc,
    perm_safes_operate: isAdmin || isBranchMgr || isAcc,
    perm_accounting_reports: isAdmin || isBranchMgr || isAcc || isCashier,
    perm_website_identity: isAdmin || isWeb || isBranchMgr,
    perm_website_pages: isAdmin || isWeb || isBranchMgr,
    perm_website_promos: isAdmin || isWeb || isBranchMgr,
    perm_travel_customers: true,
    perm_travel_branches: isAdmin || isBranchMgr,
    perm_travel_tasks: true,
    perm_services_flights: true,
    perm_services_hotels: true,
    perm_services_visas_buses: true,
    perm_services_packages: true,
    perm_sales_invoices: true,
    perm_sales_quotes: true,
    perm_sales_commissions: isAdmin || isBranchMgr || isAcc,
    perm_sales_reports: isAdmin || isBranchMgr || isAcc || isSales,
    perm_purchases_requests: isAdmin || isBranchMgr || isPurch || isAcc,
    perm_purchases_invoices: isAdmin || isBranchMgr || isPurch || isAcc,
    perm_purchases_payments: isAdmin || isBranchMgr || isAcc,
    perm_hr_employees: isAdmin || isBranchMgr || isHr,
    perm_hr_attendance: isAdmin || isBranchMgr || isHr,
    perm_hr_salaries: isAdmin || isHr,
    perm_hr_loans: isAdmin || isBranchMgr || isHr,
    perm_admin_users: isAdmin || isBranchMgr,
    perm_admin_backup: isAdmin,
    perm_admin_settings: isAdmin || isBranchMgr,
  };
}

function getDefaultModulesForRole(role: string): string[] | null {
  const r = String(role || "").toLowerCase();
  if (r === "admin" || r === "developer" || r === "super_admin") return null;
  if (r === "branch_manager") return ["sys_travel", "sys_services", "sys_sales", "sys_purchases", "sys_accounting", "sys_hr", "sys_website", "sys_admin", "sys_help"];
  if (r === "accountant" || r === "branch_accountant") return ["sys_accounting", "sys_sales", "sys_purchases", "sys_travel", "sys_services", "sys_help"];
  if (r === "cashier" || r === "branch_cashier") return ["sys_accounting", "sys_travel", "sys_services", "sys_sales", "sys_help"];
  if (r === "sales" || r === "gds_spec") return ["sys_travel", "sys_services", "sys_sales", "sys_help"];
  if (r === "purchasing") return ["sys_purchases", "sys_help"];
  if (r === "hr") return ["sys_hr", "sys_help"];
  if (r === "website_manager" || r === "branch_website_manager") return ["sys_website"];
  if (r === "inventory") return ["sys_services", "sys_purchases", "sys_help"];
  return ["sys_travel", "sys_services", "sys_sales", "sys_help"];
}

type UserFormState = PermissionFlags & {
  username: string;
  name: string;
  role: string;
  password: string;
  active: boolean;
  employee_id: string | number;
  branch_id: string | number;
  assigned_safe_id: string | number;
  must_change_password: boolean;
  can_access_all_branches: boolean;
  allowed_modules: string[] | null;
};

export default function UsersPage() {
  const { user: currentUser } = useAuth();
  const isSuperAdmin = isFullAdminUser(currentUser);
  const userBranchId = Number(currentUser?.branch_id || currentUser?.default_branch_id || 1);

  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: users = [], isLoading } = useGetUsers();
  const createMut = useCreateUser();
  const updateMut = useUpdateUser();
  const deleteMut = useDeleteUser();

  const { data: branches = [] } = useQuery<any[]>({
    queryKey: ["branches"],
    queryFn: () => apiRequest<any[]>("/api/branches"),
  });

  const { data: employees = [] } = useQuery<any[]>({
    queryKey: ["hr-employees"],
    queryFn: () => apiRequest<any[]>("/api/hr/employees").catch(() => []),
  });

  const { data: safes = [] } = useQuery<any[]>({
    queryKey: ["safes-list"],
    queryFn: () => apiRequest<any[]>("/api/safes").catch(() => []),
  });

  const [search, setSearch] = useState("");
  const [showDialog, setShowDialog] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    grp_accounting: true,
    grp_website: false,
    grp_travel: false,
    grp_services: false,
    grp_sales: false,
    grp_purchases: false,
    grp_hr: false,
    grp_admin: false,
  });

  const [form, setForm] = useState<UserFormState>(() => ({
    username: "",
    name: "",
    role: "cashier",
    password: "",
    active: true,
    employee_id: "",
    branch_id: isSuperAdmin ? "" : userBranchId,
    assigned_safe_id: "",
    must_change_password: false,
    can_access_all_branches: false,
    allowed_modules: getDefaultModulesForRole("cashier"),
    ...getDefaultPermsForRole("cashier", false),
  }));

  const availableRoles = useMemo(
    () => ROLES.filter((r) => isSuperAdmin || !r.adminOnly),
    [isSuperAdmin]
  );

  const openAdd = () => {
    setEditing(null);
    const defaultRole = isSuperAdmin ? "accountant" : "cashier";
    setForm({
      username: "",
      name: "",
      role: defaultRole,
      password: "",
      active: true,
      employee_id: "",
      branch_id: isSuperAdmin ? "" : userBranchId,
      assigned_safe_id: "",
      must_change_password: false,
      can_access_all_branches: false,
      allowed_modules: getDefaultModulesForRole(defaultRole),
      ...getDefaultPermsForRole(defaultRole, false),
    });
    setExpandedGroups({
      grp_accounting: true,
      grp_website: false,
      grp_travel: false,
      grp_services: false,
      grp_sales: false,
      grp_purchases: false,
      grp_hr: false,
      grp_admin: false,
    });
    setShowDialog(true);
  };

  const openEdit = (u: User) => {
    setEditing(u);
    const uAny = u as any;
    const roleDefaults = getDefaultPermsForRole(u.role, isFullAdminUser(u));
    const permState: any = {};
    for (const key of ALL_PERM_KEYS) {
      permState[key] = uAny[key] !== undefined && uAny[key] !== null ? Boolean(uAny[key]) : roleDefaults[key];
    }

    const parsedMods = Array.isArray(u.allowed_modules)
      ? u.allowed_modules
      : typeof u.allowed_modules === "string" && u.allowed_modules.trim()
        ? (() => {
            try {
              const p = JSON.parse(u.allowed_modules as string);
              return Array.isArray(p) ? p : null;
            } catch {
              return null;
            }
          })()
        : isFullAdminUser(u)
          ? null
          : getEffectiveAllowedModules(u);

    setForm({
      username: u.username,
      name: u.name,
      role: u.role,
      password: "",
      active: Boolean(u.active),
      employee_id: uAny.employee_id || "",
      branch_id: uAny.branch_id || uAny.default_branch_id || "",
      assigned_safe_id: uAny.assigned_safe_id || "",
      must_change_password: Boolean(uAny.must_change_password),
      can_access_all_branches: Boolean(uAny.can_access_all_branches),
      allowed_modules: parsedMods,
      ...permState,
    });
    setExpandedGroups({
      grp_accounting: true,
      grp_website: Boolean(parsedMods?.includes("sys_website")),
      grp_travel: Boolean(parsedMods?.includes("sys_travel")),
      grp_services: Boolean(parsedMods?.includes("sys_services")),
      grp_sales: Boolean(parsedMods?.includes("sys_sales")),
      grp_purchases: Boolean(parsedMods?.includes("sys_purchases")),
      grp_hr: Boolean(parsedMods?.includes("sys_hr")),
      grp_admin: Boolean(parsedMods?.includes("sys_admin")),
    });
    setShowDialog(true);
  };

  const handleRoleChange = (newRole: string) => {
    const isTargetAdmin = newRole === "admin" || newRole === "developer";
    const perms = getDefaultPermsForRole(newRole, isTargetAdmin);
    const mods = editing && form.allowed_modules !== null ? form.allowed_modules : getDefaultModulesForRole(newRole);
    setForm((prev) => ({
      ...prev,
      role: newRole,
      allowed_modules: mods,
      can_access_all_branches: isTargetAdmin ? true : prev.can_access_all_branches,
      ...perms,
    }));
  };

  const toggleAllowedModule = (modId: string) => {
    setForm((prev) => {
      const current = prev.allowed_modules === null ? [...ALL_MODULE_IDS] : [...prev.allowed_modules];
      const next = current.includes(modId)
        ? current.filter((m) => m !== modId)
        : [...current, modId];
      return { ...prev, allowed_modules: next };
    });
  };

  const toggleGroupPermissions = (group: PermGroup, enable: boolean) => {
    setForm((prev) => {
      const updates: any = {};
      for (const item of group.items) {
        updates[item.key] = enable;
      }
      return { ...prev, ...updates };
    });
  };

  const applyAllPermissionsPreset = (enable: boolean) => {
    setForm((prev) => {
      const updates: any = {};
      for (const key of ALL_PERM_KEYS) {
        updates[key] = enable;
      }
      return { ...prev, ...updates };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.username.trim() || !form.name.trim()) {
      toast({ variant: "destructive", title: "يرجى إدخال اسم المستخدم والاسم الكامل" });
      return;
    }
    if (!editing && !form.password.trim()) {
      toast({ variant: "destructive", title: "يرجى إدخال كلمة المرور للمستخدم الجديد" });
      return;
    }
    if (form.password.trim() && form.password.trim().length < 6) {
      toast({ variant: "destructive", title: "كلمة المرور يجب أن تتكون من 6 أرقام أو أحرف على الأقل" });
      return;
    }

    const permPayload: any = {};
    for (const key of ALL_PERM_KEYS) {
      permPayload[key] = Boolean(form[key]);
    }

    const isTargetAdminRole = form.role === "admin" || form.role === "developer";
    const payload: any = {
      username: form.username.trim(),
      name: form.name.trim(),
      role: form.role,
      active: form.active,
      employee_id: form.employee_id ? Number(form.employee_id) : null,
      branch_id: form.branch_id ? Number(form.branch_id) : isSuperAdmin ? 1 : userBranchId,
      default_branch_id: form.branch_id ? Number(form.branch_id) : isSuperAdmin ? 1 : userBranchId,
      assigned_safe_id: form.assigned_safe_id ? Number(form.assigned_safe_id) : null,
      must_change_password: form.must_change_password,
      can_access_all_branches: isSuperAdmin ? form.can_access_all_branches : false,
      allowed_modules: isTargetAdminRole ? null : form.allowed_modules,
      ...permPayload,
    };

    if (form.password.trim()) {
      payload.password = form.password.trim();
    }

    try {
      if (editing) {
        await updateMut.mutateAsync({ id: editing.id, data: payload });
        toast({ title: "تم تحديث المستخدم والصلاحيات التفصيلية بنجاح" });
      } else {
        await createMut.mutateAsync({ data: payload });
        toast({ title: "تم إنشاء المستخدم وصلاحياته بنجاح" });
      }
      qc.invalidateQueries({ queryKey: getGetUsersQueryKey() });
      setShowDialog(false);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "تعذر الحفظ",
        description: err?.message || "حدث خطأ أثناء حفظ بيانات المستخدم",
      });
    }
  };

  const handleDelete = async (u: User) => {
    if (u.username === "admin" || u.username === "developer" || u.role === "developer") {
      toast({ variant: "destructive", title: "لا يمكن حذف حساب الإدارة الرئيسي" });
      return;
    }
    try {
      await deleteMut.mutateAsync({ id: u.id });
      qc.invalidateQueries({ queryKey: getGetUsersQueryKey() });
      toast({ title: "تم حذف المستخدم بنجاح" });
    } catch (err: any) {
      toast({ variant: "destructive", title: "تعذر الحذف", description: err?.message });
    }
  };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        u.name.toLowerCase().includes(q) ||
        String(u.role).toLowerCase().includes(q)
    );
  }, [users, search]);

  const countDeniedTasks = (u: User) => {
    if (isFullAdminUser(u)) return 0;
    const uAny = u as any;
    let denied = 0;
    for (const key of ALL_PERM_KEYS) {
      if (uAny[key] === false) denied++;
    }
    return denied;
  };

  return (
    <AdminLayout>
      <div className="space-y-6" dir="rtl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              <Shield className="w-6 h-6 text-indigo-600" />
              إدارة المستخدمين ومصفوفة الصلاحيات التفصيلية
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              تحكم كامل بالأنظمة المصرح بها وبكل مهمة أو وظيفة فرعية داخل كل نظام لكل مستخدم
            </p>
          </div>
          <Button onClick={openAdd} className="gap-2 bg-indigo-600 hover:bg-indigo-700">
            <Plus className="w-4 h-4" />
            إضافة مستخدم جديد
          </Button>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-4">
          <div className="flex items-center gap-3 max-w-md">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث باسم المستخدم أو الاسم أو الدور..."
                className="pr-9"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="p-3 font-semibold">المستخدم</th>
                  <th className="p-3 font-semibold">الدور الوظيفي</th>
                  <th className="p-3 font-semibold">الفرع</th>
                  <th className="p-3 font-semibold">الأنظمة والمهام</th>
                  <th className="p-3 font-semibold">الحالة</th>
                  <th className="p-3 font-semibold text-left">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">
                      جاري تحميل قائمة المستخدمين...
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">
                      لا يوجد مستخدمون مطابقون للبحث
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const roleMeta = ROLES.find((r) => r.value === u.role);
                    const effMods = getEffectiveAllowedModules(u);
                    const deniedCount = countDeniedTasks(u);
                    const isProtected = u.username === "admin" || u.username === "developer" || u.role === "developer";
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3">
                          <div className="font-semibold text-slate-900">{u.name}</div>
                          <div className="text-xs text-slate-500 font-mono">@{u.username}</div>
                        </td>
                        <td className="p-3">
                          <Badge variant="outline" className="bg-indigo-50/60 text-indigo-700 border-indigo-200">
                            {roleMeta?.label || u.role}
                          </Badge>
                        </td>
                        <td className="p-3 text-slate-600">
                          <span className="inline-flex items-center gap-1 text-xs">
                            <Building2 className="w-3.5 h-3.5 text-slate-400" />
                            {(u as any).branch_name || "الفرع الرئيسي"}
                          </span>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1.5 items-center">
                            <Badge variant="secondary" className="text-xs">
                              {isFullAdminUser(u) ? "جميع الأنظمة" : `${effMods.length} أنظمة`}
                            </Badge>
                            {(u as any).assigned_safe_name && (
                              <Badge variant="outline" className="text-xs bg-indigo-50 text-indigo-700 border-indigo-200">
                                خزينة: {(u as any).assigned_safe_name}
                              </Badge>
                            )}
                            {deniedCount > 0 && (
                              <Badge variant="outline" className="text-xs bg-amber-50 text-amber-700 border-amber-200 gap-1">
                                <Lock className="w-3 h-3" />
                                {deniedCount} مهام مقيدة
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          {u.active ? (
                            <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100">نشط</Badge>
                          ) : (
                            <Badge variant="destructive">معطل</Badge>
                          )}
                        </td>
                        <td className="p-3 text-left">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openEdit(u)}
                              className="gap-1 text-indigo-700 border-indigo-200 hover:bg-indigo-50"
                            >
                              <Edit className="w-3.5 h-3.5" />
                              تعديل الصلاحيات
                            </Button>
                            {!isProtected && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleDelete(u)}
                                className="text-red-600 hover:text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <KeyRound className="w-5 h-5 text-indigo-600" />
              {editing ? `تعديل صلاحيات وبيانات: ${editing.name}` : "إضافة مستخدم جديد وتخصيص صلاحياته"}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-6">
            {/* Basic Details */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="space-y-1.5">
                <Label>اسم المستخدم (لتسجيل الدخول) *</Label>
                <Input
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  disabled={editing?.username === "admin" || editing?.username === "developer"}
                  placeholder="مثال: ahmed_acc"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label>الاسم الكامل *</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="الاسم الظاهر في الفواتير والسندات"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label>{editing ? "كلمة المرور الجديدة (اختياري)" : "كلمة المرور *"}</Label>
                <Input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder={editing ? "اتركه فارغاً للإبقاء على الحالية" : "6 أرقام أو أحرف على الأقل"}
                  required={!editing}
                />
              </div>

              <div className="space-y-1.5">
                <Label>الدور الوظيفي</Label>
                <select
                  className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                  value={form.role}
                  onChange={(e) => handleRoleChange(e.target.value)}
                  disabled={editing?.username === "admin" || editing?.username === "developer"}
                >
                  {availableRoles.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                  {!availableRoles.some((r) => r.value === form.role) && (
                    <option value={form.role}>{form.role}</option>
                  )}
                </select>
              </div>

              {isSuperAdmin && (
                <div className="space-y-1.5">
                  <Label>الفرع التابع له</Label>
                  <select
                    className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                    value={form.branch_id}
                    onChange={(e) => setForm({ ...form, branch_id: e.target.value })}
                  >
                    <option value="">الفرع الرئيسي</option>
                    {branches.map((b: any) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <Label>ربط بملف موظف (اختياري)</Label>
                <select
                  className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                  value={form.employee_id}
                  onChange={(e) => setForm({ ...form, employee_id: e.target.value })}
                >
                  <option value="">غير مرتبط بموظف</option>
                  {employees.map((emp: any) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} {emp.position ? `- ${emp.position}` : ""}
                    </option>
                  ))}
                </select>
              </div>

              {form.role !== "admin" && form.role !== "developer" && (
                <div className="space-y-1.5 md:col-span-3">
                  <Label>تخصيص الخزينة / الصندوق المسموح الوصول إليه (عزل أمين الصندوق)</Label>
                  <select
                    className="w-full h-10 rounded-md border border-indigo-200 bg-white px-3 text-sm"
                    value={form.assigned_safe_id}
                    onChange={(e) => setForm({ ...form, assigned_safe_id: e.target.value })}
                  >
                    <option value="">
                      {form.role === "cashier" ? "لم تُخصص خزينة بعد (لن يرى أي خزينة حتى يتم الربط)" : "الكل حسب صلاحيات الفرع والنظام"}
                    </option>
                    {safes.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.currency || "ريال"}){s.branch_name ? ` - ${s.branch_name}` : ""}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500">
                    عند تحديد خزينة معينة (أو لدور كاشير / أمين صندوق)، يقتصر وصول المستخدم على خزينته المخصصة فقط ولن يرى باقي الخزائن، ويمكنه استعراض وطباعة تقاريرها الدقيقة مع منع الإضافة والتعديل إلا بتصريح صريح أدناه.
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between md:col-span-3 pt-2 border-t border-slate-200/70 flex-wrap gap-4">
                <div className="flex items-center gap-2">
                  <Switch
                    checked={form.active}
                    onCheckedChange={(v) => setForm({ ...form, active: v })}
                    disabled={editing?.username === "admin" || editing?.username === "developer"}
                  />
                  <Label className="cursor-pointer">تفعيل الحساب والسماح بالدخول</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={form.must_change_password}
                    onCheckedChange={(v) => setForm({ ...form, must_change_password: v })}
                  />
                  <Label className="cursor-pointer">إلزام المستخدم بتغيير كلمة المرور عند الدخول</Label>
                </div>
                {isSuperAdmin && (
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={form.can_access_all_branches}
                      onCheckedChange={(v) => setForm({ ...form, can_access_all_branches: v })}
                    />
                    <Label className="cursor-pointer">صلاحية الوصول لجميع الفروع</Label>
                  </div>
                )}
              </div>
            </div>

            {form.role === "admin" || form.role === "developer" ? (
              <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/50 text-indigo-800 text-sm flex items-center gap-2">
                <UserCheck className="w-5 h-5 shrink-0" />
                حساب المدير العام والمطور يمتلكان كافة الصلاحيات على جميع الأنظمة والمهام بشكل تلقائي. لتقييد الصلاحيات لمستخدم، اختر دوراً وظيفياً غير المدير العام.
              </div>
            ) : (
              <div className="space-y-6">
                {/* 1. System Modules Access */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-slate-900">1. الأنظمة والإدارات المصرح بها للمستخدم</h3>
                      <p className="text-xs text-slate-500">
                        حدد الأنظمة الرئيسية التي تظهر للمستخدم في القائمة الجانبية، ثم خصص المهام الدقيقة لكل نظام بالأسفل.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setForm({ ...form, allowed_modules: [...ALL_MODULE_IDS] })}
                      >
                        تحديد كافة الأنظمة
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setForm({ ...form, allowed_modules: ["sys_help"] })}
                      >
                        إلغاء التحديد
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {SYSTEM_MODULES_META.map((mod) => {
                      const activeMods = form.allowed_modules === null ? ALL_MODULE_IDS : form.allowed_modules;
                      const isChecked = activeMods.includes(mod.id);
                      return (
                        <div
                          key={mod.id}
                          onClick={() => toggleAllowedModule(mod.id)}
                          className={`p-3 rounded-lg border cursor-pointer transition-all flex items-start gap-2.5 ${
                            isChecked
                              ? "border-indigo-400 bg-indigo-50/60 shadow-xs"
                              : "border-slate-200 bg-white hover:bg-slate-50"
                          }`}
                        >
                          <div className="mt-0.5 text-indigo-600">
                            {isChecked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-slate-300" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-bold text-slate-900">{mod.label}</div>
                            <div className="text-[11px] text-slate-500 leading-relaxed mt-0.5">{mod.description}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Granular Task-Level Permissions */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-slate-900">
                        2. التحكم التفصيلي في صلاحيات ومهام كل نظام (السماح أو المنع لكل وظيفة)
                      </h3>
                      <p className="text-xs text-slate-500">
                        يمكنك منح المستخدم نظام الحسابات العامة مثلاً مع إيقاف مهمة &quot;سندات الصرف والمصروفات&quot; فقط، وهكذا في كل الأنظمة.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                        onClick={() => applyAllPermissionsPreset(true)}
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        سماح بكل المهام
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1 text-rose-700 border-rose-200 hover:bg-rose-50"
                        onClick={() => applyAllPermissionsPreset(false)}
                      >
                        <Lock className="w-3.5 h-3.5" />
                        منع كل المهام
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {PERMISSION_GROUPS.map((group) => {
                      const activeMods = form.allowed_modules === null ? ALL_MODULE_IDS : form.allowed_modules;
                      const isModuleEnabled = activeMods.includes(group.moduleId);
                      const enabledCount = group.items.filter((i) => Boolean(form[i.key])).length;
                      const isExpanded = Boolean(expandedGroups[group.id]);

                      return (
                        <div key={group.id} className={`rounded-xl border ${group.color} overflow-hidden`}>
                          <div
                            className="p-3.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none bg-white/70"
                            onClick={() =>
                              setExpandedGroups((prev) => ({ ...prev, [group.id]: !prev[group.id] }))
                            }
                          >
                            <div className="flex items-center gap-2.5">
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4 text-slate-500" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-500" />
                              )}
                              <span className="font-bold text-sm text-slate-900">{group.title}</span>
                              <Badge
                                variant="secondary"
                                className={
                                  enabledCount === group.items.length
                                    ? "bg-emerald-100 text-emerald-700"
                                    : enabledCount === 0
                                      ? "bg-rose-100 text-rose-700"
                                      : "bg-amber-100 text-amber-800"
                                }
                              >
                                {enabledCount} / {group.items.length} مفعلة
                              </Badge>
                              {!isModuleEnabled && (
                                <Badge variant="outline" className="text-[11px] bg-slate-100 text-slate-500">
                                  النظام غير محدد أعلاه
                                </Badge>
                              )}
                            </div>

                            <div
                              className="flex items-center gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {!isModuleEnabled && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-xs text-indigo-700"
                                  onClick={() => toggleAllowedModule(group.moduleId)}
                                >
                                  + تفعيل النظام
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs bg-white"
                                onClick={() => toggleGroupPermissions(group, true)}
                              >
                                السماح بالكل
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs bg-white text-rose-600"
                                onClick={() => toggleGroupPermissions(group, false)}
                              >
                                منع الكل
                              </Button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="p-3.5 pt-2 grid grid-cols-1 md:grid-cols-2 gap-2.5 border-t border-slate-200/70">
                              {group.items.map((item) => {
                                const allowed = Boolean(form[item.key]);
                                return (
                                  <div
                                    key={item.key}
                                    className={`p-3 rounded-lg border flex items-center justify-between gap-3 transition-colors ${
                                      allowed
                                        ? "bg-white border-emerald-200"
                                        : "bg-rose-50/40 border-rose-200/80"
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                                        <span>{item.label}</span>
                                        {!allowed && (
                                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                                            ممنوع
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] text-slate-500 mt-0.5">{item.desc}</div>
                                    </div>
                                    <Switch
                                      checked={allowed}
                                      onCheckedChange={(val) =>
                                        setForm((prev) => ({ ...prev, [item.key]: val }))
                                      }
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            <DialogFooter className="gap-2 pt-4 border-t border-slate-200">
              <Button type="button" variant="outline" onClick={() => setShowDialog(false)}>
                إلغاء
              </Button>
              <Button
                type="submit"
                disabled={createMut.isPending || updateMut.isPending}
                className="bg-indigo-600 hover:bg-indigo-700"
              >
                {createMut.isPending || updateMut.isPending ? "جاري الحفظ..." : editing ? "حفظ التعديلات والصلاحيات" : "إنشاء المستخدم"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}