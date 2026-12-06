import type { User } from "@workspace/api-client-react";

export interface SystemModuleMeta {
  id: string;
  label: string;
  description: string;
  defaultRoute: string;
}

export const SYSTEM_MODULES_META: SystemModuleMeta[] = [
  {
    id: "sys_website",
    label: "إدارة الموقع الإلكتروني للعملاء",
    description: "تصميم الموقع، الهوية البصرية، الحجوزات الإلكترونية، الاستفسارات وبوابات B2B/B2C",
    defaultRoute: "/website-management"
  },
  {
    id: "sys_travel",
    label: "نظام السفريات والسياحة ERP",
    description: "العمليات اليومية، الحجز السريع، العملاء، المسافرين والوثائق",
    defaultRoute: "/travel-operations"
  },
  {
    id: "sys_services",
    label: "خدمات وحجوزات السفر",
    description: "تذاكر الطيران، الفنادق، التأشيرات، الباقات، الباصات والتأمين",
    defaultRoute: "/travel-bookings"
  },
  {
    id: "sys_sales",
    label: "المبيعات والفواتير السياحية",
    description: "الفواتير المركزية، عروض الأسعار، العمولات والتقارير السياحية",
    defaultRoute: "/travel-invoices"
  },
  {
    id: "sys_purchases",
    label: "مشتريات الخدمات والموردين",
    description: "طلبات الشراء، عروض الموردين، فواتير الموردين والتسويات",
    defaultRoute: "/travel-procurement?tab=requests"
  },
  {
    id: "sys_accounting",
    label: "نظام الحسابات العامة والقيود",
    description: "شجرة الحسابات، اليومية، سندات القبض والصرف، الصناديق والبنوك والتقارير المالية",
    defaultRoute: "/accounting?tab=dashboard"
  },
  {
    id: "sys_hr",
    label: "نظام شؤون الموظفين والوكلاء",
    description: "الموظفون، الحضور والانصراف، مسير الرواتب، السلف والإجازات",
    defaultRoute: "/hr?view=employees"
  },
  {
    id: "sys_enterprise",
    label: "الأنظمة العالمية المتقدمة (NDC / GDS)",
    description: "بوابة NDC، شاشة GDS، مجمع الفنادق، ZATCA ومركز التنبيهات",
    defaultRoute: "/travel-ndc-hub"
  },
  {
    id: "sys_admin",
    label: "إدارة وتهيئة النظام والأمان",
    description: "المستخدمون والصلاحيات، التدقيق، العملات، الفروع، النسخ الاحتياطي والإعدادات",
    defaultRoute: "/settings"
  },
  {
    id: "sys_help",
    label: "المساعدة والدعم والبرشورات",
    description: "دليل التشغيل والبرشورات التعريفية",
    defaultRoute: "/system-guide"
  }
];

export const ALL_MODULE_IDS = SYSTEM_MODULES_META.map((m) => m.id);

export function isFullAdminUser(user?: User | null): boolean {
  if (!user) return false;
  const role = String(user.role || "").toLowerCase();
  const uname = String(user.username || "").toLowerCase();
  if (role === "developer" || uname === "developer") return true;
  if (uname === "admin") return true;
  return (
    role === "admin" ||
    role === "general_manager" ||
    role === "manager" ||
    role === "مدير" ||
    role === "مدير عام" ||
    role === "مدير عام الشركة"
  );
}

export const BRANCH_ADMIN_ALLOWED_PREFIXES = [
  "/users",
  "/audit",
  "/currencies",
  "/document-print-settings",
  "/print-log",
];

export function isBranchManagerRole(user?: User | null): boolean {
  if (!user) return false;
  const role = String(user.role || "").trim().toLowerCase();
  return (
    role === "branch_manager" ||
    role === "مدير فرع" ||
    Boolean((user as any)?.is_branch_manager) ||
    (Array.isArray((user as any)?.managed_branch_ids) && (user as any).managed_branch_ids.length > 0)
  );
}

/**
 * Returns the explicit list of permitted module IDs when configured,
 * OR computes the legacy role-based list when `allowed_modules` is null/undefined.
 */
export function getEffectiveAllowedModules(user?: User | null): string[] {
  if (!user) return [];

  if (Array.isArray(user.allowed_modules) && user.allowed_modules.length > 0) {
    return Array.from(new Set(user.allowed_modules.filter((m) => ALL_MODULE_IDS.includes(m))));
  }

  if (isFullAdminUser(user)) {
    return [...ALL_MODULE_IDS];
  }

  const role = String(user.role || "").trim().toLowerCase();
  if (role === "branch_manager" || role === "مدير فرع") {
    return ["sys_travel", "sys_services", "sys_sales", "sys_purchases", "sys_accounting", "sys_hr", "sys_website", "sys_admin", "sys_help"];
  }
  if (
    role === "branch_website_manager" ||
    role === "مسؤول موقع فرع" ||
    role === "مسؤول إدارة موقع فرع" ||
    role === "مسؤول إدارة موقع فرع محدد (مقيد بالفرع)" ||
    role === "مدير موقع فرع"
  ) {
    return ["sys_website"];
  }
  if (role === "website_manager" || role === "مدير الموقع الإلكتروني" || role === "مسؤول إدارة الموقع الإلكتروني فقط") {
    return ["sys_website"];
  }
  if (role === "cashier" || role === "كاشير" || role === "branch_cashier" || role === "كاشير فرع" || role === "أمين صندوق") {
    return ["sys_accounting", "sys_enterprise", "sys_travel", "sys_services", "sys_sales", "sys_help"];
  }
  if (role === "sales" || role === "branch_sales" || role === "gds_spec" || role === "موظف مبيعات" || role === "موظف مبيعات فرع" || role === "موظف مبيعات وحجوزات سياحية" || role === "أخصائي أنظمة GDS وإصدار التذاكر") {
    return ["sys_travel", "sys_services", "sys_sales", "sys_help"];
  }
  if (role === "purchasing" || role === "موظف مشتريات" || role === "مسؤول مشتريات الخدمات والموردين") {
    return ["sys_purchases", "sys_help"];
  }
  if (role === "accountant" || role === "محاسب" || role === "branch_accountant" || role === "محاسب فرع") {
    return ["sys_enterprise", "sys_travel", "sys_services", "sys_sales", "sys_purchases", "sys_accounting", "sys_help"];
  }
  if (role === "inventory" || role === "storekeeper" || role === "أمين مخزن") {
    return ["sys_services", "sys_purchases", "sys_help"];
  }
  if (role === "hr" || role === "شؤون موظفين") {
    return ["sys_hr", "sys_help"];
  }

  return ["sys_travel", "sys_services", "sys_sales", "sys_help"];
}

export const FALSE_DEFAULT_PERMS = new Set(["perm_approve", "perm_audit", "perm_safes_manage", "perm_safes_operate"]);

export function hasUserPermission(user: User | null | undefined, permKey?: string): boolean {
  if (!user) return false;
  if (!permKey) return true;
  if (isFullAdminUser(user)) return true;
  const val = (user as any)[permKey];
  if (val !== undefined && val !== null) {
    return Boolean(val);
  }
  if (permKey === "perm_safes_manage" || permKey === "perm_safes_operate") {
    const r = String(user.role || "").trim().toLowerCase();
    if (r === "branch_manager" || r === "مدير فرع") return true;
    if (r === "accountant" || r === "branch_accountant" || r === "محاسب" || r === "محاسب فرع") {
      return hasUserPermission(user, "perm_accounting_safes");
    }
    return false;
  }
  return !FALSE_DEFAULT_PERMS.has(permKey);
}

export function hasAnyUserPermission(user: User | null | undefined, permKeys: string[]): boolean {
  if (!user) return false;
  if (isFullAdminUser(user)) return true;
  return permKeys.some((k) => hasUserPermission(user, k));
}

export function isModuleAllowed(user: User | null | undefined, moduleId: string): boolean {
  if (!user) return false;
  // Explicit custom module restrictions override even admin/role defaults unless developer or system admin with no restriction
  if (Array.isArray(user.allowed_modules) && user.allowed_modules.length > 0) {
    // Allow developer account safety valve only if developer
    if (String(user.role || "").toLowerCase() === "developer" || String(user.username || "").toLowerCase() === "developer") {
      return true;
    }
    return user.allowed_modules.includes(moduleId);
  }
  return getEffectiveAllowedModules(user).includes(moduleId);
}

const ROUTE_MODULE_RULES: Array<{ prefixes: string[]; moduleId: string }> = [
  {
    prefixes: [
      "/website-management",
      "/travel/website-management",
      "/branch-website",
      "/travel/branch-website"
    ],
    moduleId: "sys_website"
  },
  {
    prefixes: [
      "/travel-ndc",
      "/travel/ndc",
      "/travel-gds",
      "/travel/gds",
      "/travel-hotel-aggregator",
      "/travel/hotel-aggregator",
      "/travel/markup-rules",
      "/travel-charter",
      "/travel/charter",
      "/travel/allotments",
      "/travel-zatca",
      "/travel/zatca",
      "/travel-vcc",
      "/travel/vcc",
      "/travel-smart-itinerary",
      "/travel/smart-itinerary",
      "/travel/ai-itinerary",
      "/travel-b2b",
      "/travel/b2b",
      "/travel-b2c",
      "/travel/b2c",
      "/travel-bsp",
      "/travel/bsp",
      "/travel-notifications",
      "/travel/notifications",
      "/whatsapp",
      "/whatsapp-chat",
      "/travel/whatsapp-chat",
      "/notifications",
      "/travel-atb",
      "/travel/atb"
    ],
    moduleId: "sys_enterprise"
  },
  {
    prefixes: [
      "/travel-operations",
      "/travel/operations",
      "/travel-wizard",
      "/travel/wizard",
      "/pos",
      "/travel-manager",
      "/travel/manager",
      "/travel-approvals",
      "/travel/approvals",
      "/travel-branches",
      "/travel/branches",
      "/travel-branches-hub",
      "/travel/branches-hub",
      "/travel-manager-dashboard",
      "/travel/manager-dashboard",
      "/travel-tasks",
      "/travel/tasks",
      "/customers",
      "/passengers",
      "/travel/passengers",
      "/travel-documents",
      "/travel/documents",
      "/travel-settings",
      "/travel/settings"
    ],
    moduleId: "sys_travel"
  },
  {
    prefixes: [
      "/travel-bookings",
      "/travel/bookings",
      "/products",
      "/travel-bus",
      "/travel/bus",
      "/travel-refunds",
      "/travel/refunds",
      "/returns",
      "/travel-modifications",
      "/travel/modifications",
      "/travel-hotels",
      "/travel/hotels",
      "/travel-visas",
      "/travel/visas",
      "/travel-packages",
      "/travel/packages",
      "/travel-tours",
      "/travel/tours",
      "/travel-transport",
      "/travel/transport",
      "/travel-insurance",
      "/travel/insurance",
      "/travel-airlines",
      "/travel/airlines",
      "/categories",
      "/travel-airports",
      "/travel/airports",
      "/inventory"
    ],
    moduleId: "sys_services"
  },
  {
    prefixes: [
      "/travel-invoices",
      "/travel/invoices",
      "/orders",
      "/travel-quotations",
      "/travel/quotations",
      "/travel-commissions",
      "/travel/commissions",
      "/reports",
      "/travel-reports",
      "/travel/reports",
      "/travel-customer-statement",
      "/travel/customer-statement",
      "/travel/sales-statement"
    ],
    moduleId: "sys_sales"
  },
  {
    prefixes: [
      "/travel-procurement",
      "/travel/procurement",
      "/purchases",
      "/travel-suppliers",
      "/travel/suppliers",
      "/suppliers"
    ],
    moduleId: "sys_purchases"
  },
  {
    prefixes: [
      "/accounting",
      "/expenses",
      "/onyx-erp"
    ],
    moduleId: "sys_accounting"
  },
  {
    prefixes: ["/hr"],
    moduleId: "sys_hr"
  },
  {
    prefixes: [
      "/users",
      "/audit",
      "/currencies",
      "/document-print-settings",
      "/branches",
      "/backup-restore",
      "/backup",
      "/system-backup",
      "/sync-center",
      "/cloud-sync",
      "/licenses",
      "/print-log",
      "/recycle-bin",
      "/travel/recycle-bin",
      "/settings",
      "/main-server-settings",
      "/device-management",
      "/tables",
      "/shifts"
    ],
    moduleId: "sys_admin"
  },
  {
    prefixes: ["/brochures", "/system-guide"],
    moduleId: "sys_help"
  }
];

/**
 * Shared routes accessible when a user owns ANY of several modules.
 */
const MULTI_MODULE_ROUTES: Array<{ prefixes: string[]; moduleIds: string[] }> = [
  {
    prefixes: [
      "/travel-b2b",
      "/travel/b2b",
      "/travel-b2b-portal",
      "/travel/b2b-portal",
      "/travel-b2c",
      "/travel/b2c",
      "/travel-b2c-portal",
      "/travel/b2c-portal",
      "/travel-notifications",
      "/travel/notifications",
      "/travel-notifications-hub",
      "/travel/notifications-hub",
      "/whatsapp",
      "/whatsapp-hub",
      "/whatsapp-chat",
      "/travel/whatsapp-chat",
      "/notifications"
    ],
    moduleIds: ["sys_website", "sys_enterprise"]
  },
  {
    prefixes: ["/travel-dashboard", "/travel/dashboard", "/dashboard"],
    moduleIds: ["sys_travel", "sys_enterprise", "sys_admin"]
  }
];

const GRANULAR_PATH_RULES: Array<{ prefixes: string[]; anyPerms: string[] }> = [
  // Website & Identity
  { prefixes: ["/website-management", "/travel/website-management", "/branch-website", "/travel/branch-website"], anyPerms: ["perm_website_identity", "perm_website_pages", "perm_website_promos"] },

  // Travel ERP
  { prefixes: ["/customers", "/passengers", "/travel/passengers", "/travel-documents", "/travel/documents"], anyPerms: ["perm_travel_customers"] },
  { prefixes: ["/travel-manager", "/travel/manager", "/travel-approvals", "/travel/approvals", "/travel-branches", "/travel/branches", "/travel-branches-hub", "/travel/branches-hub", "/travel-manager-dashboard", "/travel/manager-dashboard"], anyPerms: ["perm_travel_branches"] },
  { prefixes: ["/travel-operations", "/travel/operations", "/travel-wizard", "/travel/wizard", "/pos", "/travel-tasks", "/travel/tasks"], anyPerms: ["perm_travel_tasks"] },

  // Travel Services & Bookings
  { prefixes: ["/travel-bookings", "/travel/bookings", "/products"], anyPerms: ["perm_services_flights"] },
  { prefixes: ["/travel-hotels", "/travel/hotels"], anyPerms: ["perm_services_hotels"] },
  { prefixes: ["/travel-visas", "/travel/visas", "/travel-bus", "/travel/bus", "/travel-transport", "/travel/transport"], anyPerms: ["perm_services_visas_buses"] },
  { prefixes: ["/travel-packages", "/travel/packages", "/travel-tours", "/travel/tours", "/travel-insurance", "/travel/insurance"], anyPerms: ["perm_services_packages"] },
  { prefixes: ["/travel-refunds", "/travel/refunds", "/returns"], anyPerms: ["perm_return"] },

  // Sales & Invoices
  { prefixes: ["/travel-invoices", "/travel/invoices", "/orders"], anyPerms: ["perm_sales_invoices"] },
  { prefixes: ["/travel-quotations", "/travel/quotations"], anyPerms: ["perm_sales_quotes"] },
  { prefixes: ["/travel-commissions", "/travel/commissions"], anyPerms: ["perm_sales_commissions"] },
  { prefixes: ["/travel-reports", "/travel/reports", "/reports", "/travel-customer-statement", "/travel/customer-statement", "/travel/sales-statement"], anyPerms: ["perm_sales_reports"] },

  // Procurement
  { prefixes: ["/travel-procurement", "/travel/procurement", "/purchases", "/travel-suppliers", "/travel/suppliers", "/suppliers"], anyPerms: ["perm_purchases_requests", "perm_purchases_invoices", "perm_purchases_payments"] },

  // Accounting & Expenses
  { prefixes: ["/expenses"], anyPerms: ["perm_accounting_payment"] },
  { prefixes: ["/accounting", "/onyx-erp"], anyPerms: ["perm_accounting_receipt", "perm_accounting_payment", "perm_accounting_journal", "perm_accounting_safes", "perm_accounting_reports", "perm_edit_entries", "perm_close_periods"] },

  // HR
  { prefixes: ["/hr"], anyPerms: ["perm_hr_employees", "perm_hr_attendance", "perm_hr_salaries", "perm_hr_loans", "perm_view_salaries"] },

  // Admin & Settings
  { prefixes: ["/users"], anyPerms: ["perm_admin_users"] },
  { prefixes: ["/audit"], anyPerms: ["perm_audit", "perm_admin_users"] },
  { prefixes: ["/backup-restore", "/backup", "/system-backup"], anyPerms: ["perm_admin_backup"] },
  { prefixes: ["/settings", "/main-server-settings", "/device-management", "/currencies", "/branches", "/document-print-settings", "/print-log", "/recycle-bin", "/travel/recycle-bin", "/sync-center", "/cloud-sync", "/tables", "/shifts"], anyPerms: ["perm_admin_settings"] },
];

export function isQueryRoutePermitted(user: User | null | undefined, fullPath: string): boolean {
  if (!user || isFullAdminUser(user)) return true;
  const [cleanPathRaw, queryStr] = (fullPath || "/").split("?");
  const cleanPath = cleanPathRaw || "/";
  if (!queryStr) return true;
  const params = new URLSearchParams(queryStr);
  const tab = params.get("tab");
  const view = params.get("view");

  if (cleanPath.startsWith("/accounting") && tab) {
    if (tab === "payment_vouchers") return hasUserPermission(user, "perm_accounting_payment");
    if (tab === "receipt_vouchers") return hasUserPermission(user, "perm_accounting_receipt");
    if (["chart", "journal", "manual_journal_entry", "cost_centers", "assets", "opening_balances", "recurring"].includes(tab)) {
      return hasUserPermission(user, "perm_accounting_journal");
    }
    if (["safes", "banks"].includes(tab)) return hasUserPermission(user, "perm_accounting_safes");
    if (["periods", "fiscal_periods"].includes(tab)) return hasUserPermission(user, "perm_close_periods");
    if (["reports", "trial_balance", "financials", "statements"].includes(tab)) return hasUserPermission(user, "perm_accounting_reports");
  }

  if (cleanPath.startsWith("/travel-procurement") && tab) {
    if (["requests", "rfqs", "orders"].includes(tab)) return hasUserPermission(user, "perm_purchases_requests");
    if (tab === "invoices") return hasUserPermission(user, "perm_purchases_invoices");
    if (tab === "payments") return hasUserPermission(user, "perm_purchases_payments");
  }

  if (cleanPath.startsWith("/hr") && view) {
    if (view === "employees" || view === "hr_coding_jobs") return hasUserPermission(user, "perm_hr_employees");
    if (view === "attendance" || view === "leaves") return hasUserPermission(user, "perm_hr_attendance");
    if (view === "salaries") return hasUserPermission(user, "perm_hr_salaries");
    if (view === "loans") return hasUserPermission(user, "perm_hr_loans");
  }

  return true;
}

export function isPathAllowedForUser(user: User | null | undefined, pathname: string): boolean {
  if (!user) return false;
  const cleanPath = (pathname || "/").split("?")[0] || "/";
  if (cleanPath === "/login" || cleanPath === "/client" || cleanPath.startsWith("/portal") || cleanPath.startsWith("/site/") || cleanPath === "/online" || cleanPath === "/booking" || cleanPath === "/website") {
    return true;
  }

  // Granular task-level check first
  for (const gRule of GRANULAR_PATH_RULES) {
    if (gRule.prefixes.some((p) => cleanPath === p || cleanPath.startsWith(p + "/"))) {
      if (!hasAnyUserPermission(user, gRule.anyPerms)) {
        return false;
      }
      break;
    }
  }

  if (!isQueryRoutePermitted(user, pathname)) {
    return false;
  }

  const allowedModules = getEffectiveAllowedModules(user);

  // Root or dashboard path
  if (cleanPath === "/" || cleanPath === "/travel" || cleanPath === "/travel-dashboard" || cleanPath === "/travel/dashboard" || cleanPath === "/dashboard") {
    return allowedModules.some((m) => ["sys_travel", "sys_enterprise", "sys_admin"].includes(m));
  }

  for (const multi of MULTI_MODULE_ROUTES) {
    if (multi.prefixes.some((p) => cleanPath === p || cleanPath.startsWith(p + "/"))) {
      if (multi.moduleIds.some((m) => allowedModules.includes(m))) {
        return true;
      }
      return false;
    }
  }

  for (const rule of ROUTE_MODULE_RULES) {
    if (rule.prefixes.some((p) => cleanPath === p || cleanPath.startsWith(p + "/") || cleanPath.startsWith(p))) {
      return allowedModules.includes(rule.moduleId);
    }
  }

  // Staff operational route fallback
  const role = String(user.role || "").trim().toLowerCase();
  const isBranchWebsiteRole = [
    "branch_website_manager",
    "مسؤول موقع فرع",
    "مسؤول إدارة موقع فرع",
    "مسؤول إدارة موقع فرع محدد (مقيد بالفرع)",
    "مدير موقع فرع",
  ].includes(role);
  if (isBranchWebsiteRole && (cleanPath === "/branch-website" || cleanPath === "/travel/branch-website")) {
    return true;
  }

  const isStaffRole = [
    "branch_manager", "branch_accountant", "branch_cashier", "branch_sales", "branch_supervisor",
    "مدير فرع", "محاسب فرع", "كاشير فرع", "موظف مبيعات فرع",
    "accountant", "محاسب", "sales", "موظف مبيعات", "cashier", "كاشير", "hr", "شؤون موظفين", "purchasing", "storekeeper", "inventory"
  ].includes(role);
  if (
    (role === "branch_manager" || role === "مدير فرع") &&
    (cleanPath.startsWith("/branch-website") || cleanPath.startsWith("/travel/branch-website"))
  ) {
    return true;
  }
  if (isStaffRole && (cleanPath.startsWith("/travel") || cleanPath.startsWith("/accounting") || cleanPath.startsWith("/hr") || cleanPath.startsWith("/pos") || cleanPath.startsWith("/dashboard") || cleanPath.startsWith("/whatsapp") || cleanPath.startsWith("/notifications"))) {
    return true;
  }

  // Fallback: require general admin/travel permission if unmatched
  return isFullAdminUser(user);
}

const MODULE_CANDIDATE_ROUTES: Record<string, string[]> = {
  sys_website: ["/website-management", "/branch-website", "/travel-b2c-portal", "/travel-b2b-portal"],
  sys_travel: ["/travel-operations", "/customers", "/passengers", "/travel-branches-hub", "/travel-wizard", "/travel-tasks"],
  sys_services: ["/travel-bookings", "/travel-hotels", "/travel-visas", "/travel-packages", "/travel-refunds", "/travel-airlines"],
  sys_sales: ["/travel-invoices", "/travel-quotations", "/travel-commissions", "/travel-reports"],
  sys_purchases: ["/travel-procurement?tab=requests", "/travel-procurement?tab=invoices", "/travel-procurement?tab=payments", "/travel-suppliers"],
  sys_accounting: ["/accounting?tab=dashboard", "/accounting?tab=receipt_vouchers", "/accounting?tab=payment_vouchers", "/accounting?tab=journal", "/accounting?tab=safes", "/accounting?tab=reports", "/expenses"],
  sys_hr: ["/hr?view=employees", "/hr?view=attendance", "/hr?view=salaries", "/hr?view=loans"],
  sys_enterprise: ["/travel-ndc-hub", "/travel-gds-terminal", "/travel-hotel-aggregator"],
  sys_admin: ["/settings", "/users", "/backup-restore", "/audit", "/currencies", "/branches"],
  sys_help: ["/system-guide", "/brochures"],
};

function findFirstAllowedRouteForModule(user: User, moduleId: string): string | null {
  const candidates = MODULE_CANDIDATE_ROUTES[moduleId] || [];
  for (const r of candidates) {
    if (isPathAllowedForUser(user, r)) return r;
  }
  return null;
}

export function getDefaultLandingRoute(user?: User | null): string {
  if (!user) return "/login";

  const role = String(user.role || "").trim().toLowerCase();
  const isBranchWebsiteRole = [
    "branch_website_manager",
    "مسؤول موقع فرع",
    "مسؤول إدارة موقع فرع",
    "مسؤول إدارة موقع فرع محدد (مقيد بالفرع)",
    "مدير موقع فرع",
  ].includes(role);

  if (isBranchWebsiteRole) {
    return "/branch-website";
  }

  const hasExplicit = Array.isArray(user.allowed_modules) && user.allowed_modules.length > 0;
  const allowed = getEffectiveAllowedModules(user);

  if (hasExplicit) {
    if (allowed.length === 1) {
      const r = findFirstAllowedRouteForModule(user, allowed[0]);
      if (r) return r;
      const meta = SYSTEM_MODULES_META.find((m) => m.id === allowed[0]);
      if (meta && isPathAllowedForUser(user, meta.defaultRoute)) return meta.defaultRoute;
    }
    if (allowed.includes("sys_travel") || allowed.includes("sys_enterprise") || allowed.includes("sys_admin")) {
      return "/travel-dashboard";
    }
    for (const modId of allowed) {
      const r = findFirstAllowedRouteForModule(user, modId);
      if (r) return r;
    }
  }

  if (role === "website_manager" || role === "مدير الموقع الإلكتروني" || role === "مسؤول إدارة الموقع الإلكتروني فقط") {
    return findFirstAllowedRouteForModule(user, "sys_website") || "/website-management";
  }
  if (role === "hr" || role === "شؤون موظفين") {
    return findFirstAllowedRouteForModule(user, "sys_hr") || "/hr?view=employees";
  }
  if (role === "purchasing" || role === "موظف مشتريات" || role === "مسؤول مشتريات الخدمات والموردين") {
    return findFirstAllowedRouteForModule(user, "sys_purchases") || "/travel-procurement?tab=requests";
  }
  if (role === "accountant" || role === "محاسب") {
    return findFirstAllowedRouteForModule(user, "sys_accounting") || "/accounting?tab=dashboard";
  }
  if (role === "inventory" || role === "storekeeper" || role === "أمين مخزن") {
    return findFirstAllowedRouteForModule(user, "sys_services") || "/travel-bookings";
  }

  for (const modId of allowed) {
    if (modId === "sys_travel" || modId === "sys_enterprise") return "/travel-dashboard";
    const r = findFirstAllowedRouteForModule(user, modId);
    if (r) return r;
  }

  return "/travel-dashboard";
}
