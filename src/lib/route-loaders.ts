import React, { lazy } from "react";
import type { User } from "@workspace/api-client-react";
import { getEffectiveAllowedModules } from "@/lib/permissions";

type ModuleLoader<T extends React.ComponentType<any> = React.ComponentType<any>> = () => Promise<{
  default: T;
}>;

const loaderPromiseCache = new Map<ModuleLoader<any>, Promise<{ default: any }>>();
const loadedLoaders = new Set<ModuleLoader<any>>();

async function loadWithRetry<T extends React.ComponentType<any>>(
  factory: ModuleLoader<T>
): Promise<{ default: T }> {
  const cached = loaderPromiseCache.get(factory);
  if (cached) {
    return cached as Promise<{ default: T }>;
  }

  const promise = (async () => {
    const delays = [200, 500];
    let lastError: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        const mod = await factory();
        loadedLoaders.add(factory);
        return mod;
      } catch (err) {
        lastError = err;
        if (attempt < delays.length) {
          await new Promise((r) => setTimeout(r, delays[attempt]));
        }
      }
    }
    loaderPromiseCache.delete(factory);
    if (typeof window !== "undefined") {
      try {
        const key = "omnifly_chunk_reload_at";
        const lastReload = Number(sessionStorage.getItem(key) || "0");
        if (!lastReload || Date.now() - lastReload > 15000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
          return await new Promise<{ default: T }>(() => {});
        }
      } catch {}
    }
    throw lastError;
  })();

  loaderPromiseCache.set(factory, promise);
  return promise;
}

export function lazyWithRetry<T extends React.ComponentType<any>>(factory: ModuleLoader<T>) {
  return lazy(() => loadWithRetry(factory));
}

export const routeLoaders = {
  travelDashboard: () => import("@/pages/travel-dashboard"),
  pos: () => import("@/pages/pos"),
  dashboard: () => import("@/pages/dashboard"),
  products: () => import("@/pages/products"),
  categories: () => import("@/pages/categories"),
  orders: () => import("@/pages/orders"),
  customers: () => import("@/pages/customers"),
  users: () => import("@/pages/users"),
  reports: () => import("@/pages/reports"),
  settings: () => import("@/pages/settings"),
  printLog: () => import("@/pages/print-log"),
  hr: () => import("@/pages/hr"),
  returns: () => import("@/pages/returns"),
  accounting: () => import("@/pages/accounting"),
  documentPrintSettings: () => import("@/pages/document-print-settings"),
  onyxErp: () => import("@/pages/onyx-erp"),
  licenses: () => import("@/pages/licenses"),
  suppliers: () => import("@/pages/suppliers"),
  expenses: () => import("@/pages/expenses"),
  inventory: () => import("@/pages/inventory"),
  branches: () => import("@/pages/branches"),
  tables: () => import("@/pages/tables"),
  shifts: () => import("@/pages/shifts"),
  currencies: () => import("@/pages/currencies"),
  audit: () => import("@/pages/audit"),
  systemGuide: () => import("@/pages/system-guide"),
  brochures: () => import("@/pages/brochures"),
  backupRestore: () => import("@/pages/backup-restore"),
  cashierStatement: () => import("@/pages/cashier-statement"),
  passengers: () => import("@/pages/passengers"),
  travelBookings: () => import("@/pages/travel-bookings"),
  travelVisas: () => import("@/pages/travel-visas"),
  travelHotels: () => import("@/pages/travel-hotels"),
  travelDocuments: () => import("@/pages/travel-documents"),
  travelAirlines: () => import("@/pages/travel-airlines"),
  travelAirports: () => import("@/pages/travel-airports"),
  travelHotelsDb: () => import("@/pages/travel-hotels-db"),
  travelRefunds: () => import("@/pages/travel-refunds"),
  travelModifications: () => import("@/pages/travel-modifications"),
  travelPackages: () => import("@/pages/travel-packages"),
  travelTransport: () => import("@/pages/travel-transport"),
  travelBusTickets: () => import("@/pages/travel-bus-tickets"),
  travelInsurance: () => import("@/pages/travel-insurance"),
  travelSuppliers: () => import("@/pages/travel-suppliers"),
  travelInvoices: () => import("@/pages/travel-invoices"),
  travelQuotations: () => import("@/pages/travel-quotations"),
  travelProcurement: () => import("@/pages/travel-procurement"),
  travelCommissions: () => import("@/pages/travel-commissions"),
  travelReports: () => import("@/pages/travel-reports"),
  travelDailyOperations: () => import("@/pages/travel-daily-operations"),
  travelTasks: () => import("@/pages/travel-tasks"),
  travelSettings: () => import("@/pages/travel-settings"),
  travelWizardBooking: () => import("@/pages/travel-wizard-booking"),
  travelApprovals: () => import("@/pages/travel-approvals"),
  travelBranchesHub: () => import("@/pages/travel-branches-hub"),
  travelManagerDashboard: () => import("@/pages/travel-manager-dashboard"),
  travelGdsTerminal: () => import("@/pages/travel-gds-terminal"),
  travelB2bPortal: () => import("@/pages/travel-b2b-portal"),
  travelB2cPortal: () => import("@/pages/travel-b2c-portal"),
  travelBspReconciliation: () => import("@/pages/travel-bsp-reconciliation"),
  travelNotificationsHub: () => import("@/pages/travel-notifications-hub"),
  travelAtbPrinting: () => import("@/pages/travel-atb-printing"),
  travelNdcHub: () => import("@/pages/travel-ndc-hub"),
  travelHotelAggregator: () => import("@/pages/travel-hotel-aggregator"),
  travelCharterAllotments: () => import("@/pages/travel-charter-allotments"),
  travelZatcaCompliance: () => import("@/pages/travel-zatca-compliance"),
  travelVccPayments: () => import("@/pages/travel-vcc-payments"),
  travelSmartItinerary: () => import("@/pages/travel-smart-itinerary"),
  customerPortal: () => import("@/pages/customer-portal"),
  websiteManagement: () => import("@/pages/website-management"),
  branchWebsite: () => import("@/pages/branch-website"),
  syncCenter: () => import("@/pages/sync-center"),
  recycleBin: () => import("@/pages/recycle-bin"),
  whatsappChat: () => import("@/pages/whatsapp-chat"),
  travelEmbassies: () => import("@/pages/travel-embassies"),
  mainServerSettings: () => import("@/pages/main-server-settings"),
  deviceManagement: () => import("@/pages/device-management"),
  clientPortalApp: () => import("@/pages/client-portal-app"),
} satisfies Record<string, ModuleLoader<any>>;

const ROUTE_LOADER_RULES: Array<{ prefixes: string[]; loader: ModuleLoader<any> }> = [
  { prefixes: ["/main-server-settings"], loader: routeLoaders.mainServerSettings },
  { prefixes: ["/device-management"], loader: routeLoaders.deviceManagement },
  { prefixes: ["/client"], loader: routeLoaders.clientPortalApp },
  { prefixes: ["/travel-embassies", "/travel/embassies"], loader: routeLoaders.travelEmbassies },
  { prefixes: ["/portal", "/site", "/online", "/booking", "/website"], loader: routeLoaders.customerPortal },
  { prefixes: ["/branch-website", "/travel/branch-website"], loader: routeLoaders.branchWebsite },
  { prefixes: ["/website-management", "/travel/website-management"], loader: routeLoaders.websiteManagement },
  { prefixes: ["/travel-dashboard", "/travel/dashboard", "/dashboard"], loader: routeLoaders.travelDashboard },
  { prefixes: ["/travel-operations", "/travel/operations"], loader: routeLoaders.travelDailyOperations },
  { prefixes: ["/travel-tasks", "/travel/tasks"], loader: routeLoaders.travelTasks },
  { prefixes: ["/travel-settings", "/travel/settings"], loader: routeLoaders.travelSettings },
  { prefixes: ["/passengers", "/travel/passengers"], loader: routeLoaders.passengers },
  { prefixes: ["/travel-documents", "/travel/documents"], loader: routeLoaders.travelDocuments },
  { prefixes: ["/travel-airlines", "/travel/airlines", "/categories"], loader: routeLoaders.travelAirlines },
  { prefixes: ["/travel-airports", "/travel/airports"], loader: routeLoaders.travelAirports },
  { prefixes: ["/travel-hotels-db", "/travel/hotels-db", "/travel/hotels-catalog"], loader: routeLoaders.travelHotelsDb },
  { prefixes: ["/travel-bookings", "/travel/bookings", "/products"], loader: routeLoaders.travelBookings },
  { prefixes: ["/travel-wizard", "/travel/wizard", "/pos"], loader: routeLoaders.travelWizardBooking },
  { prefixes: ["/travel-approvals", "/travel/approvals"], loader: routeLoaders.travelApprovals },
  { prefixes: ["/travel-branches-hub", "/travel/branches"], loader: routeLoaders.travelBranchesHub },
  { prefixes: ["/travel-manager-dashboard", "/travel/manager"], loader: routeLoaders.travelManagerDashboard },
  { prefixes: ["/travel-refunds", "/travel/refunds"], loader: routeLoaders.travelRefunds },
  { prefixes: ["/travel-modifications", "/travel/modifications"], loader: routeLoaders.travelModifications },
  { prefixes: ["/travel-visas", "/travel/visas"], loader: routeLoaders.travelVisas },
  { prefixes: ["/travel-hotels", "/travel/hotels"], loader: routeLoaders.travelHotels },
  { prefixes: ["/travel-tours", "/travel/tours", "/travel-packages", "/travel/packages"], loader: routeLoaders.travelPackages },
  { prefixes: ["/travel-transport", "/travel/transport"], loader: routeLoaders.travelTransport },
  { prefixes: ["/travel-bus-tickets", "/travel/bus-tickets", "/travel-bus-bookings", "/travel/bus-bookings", "/travel/buses"], loader: routeLoaders.travelBusTickets },
  { prefixes: ["/travel-insurance", "/travel/insurance"], loader: routeLoaders.travelInsurance },
  { prefixes: ["/travel-suppliers", "/travel/suppliers", "/suppliers"], loader: routeLoaders.travelSuppliers },
  { prefixes: ["/travel-invoices", "/travel/invoices", "/orders"], loader: routeLoaders.travelInvoices },
  { prefixes: ["/travel-quotations", "/travel/quotations"], loader: routeLoaders.travelQuotations },
  { prefixes: ["/travel-procurement", "/travel/procurement", "/purchases"], loader: routeLoaders.travelProcurement },
  { prefixes: ["/travel-commissions", "/travel/commissions"], loader: routeLoaders.travelCommissions },
  { prefixes: ["/travel-reports", "/travel/reports", "/reports/cashier-statement", "/reports"], loader: routeLoaders.travelReports },
  { prefixes: ["/travel-customer-statement", "/travel/customer-statement", "/travel/sales-statement"], loader: routeLoaders.cashierStatement },
  { prefixes: ["/travel-gds-terminal", "/travel/gds"], loader: routeLoaders.travelGdsTerminal },
  { prefixes: ["/travel-b2b-portal", "/travel/b2b"], loader: routeLoaders.travelB2bPortal },
  { prefixes: ["/travel-b2c-portal", "/travel/b2c"], loader: routeLoaders.travelB2cPortal },
  { prefixes: ["/travel-bsp-reconciliation", "/travel/bsp"], loader: routeLoaders.travelBspReconciliation },
  { prefixes: ["/whatsapp-chat", "/travel/whatsapp-chat"], loader: routeLoaders.whatsappChat },
  { prefixes: ["/travel-notifications-hub", "/travel/notifications", "/whatsapp", "/notifications"], loader: routeLoaders.travelNotificationsHub },
  { prefixes: ["/travel-atb-printing", "/travel/atb"], loader: routeLoaders.travelAtbPrinting },
  { prefixes: ["/travel-ndc-hub", "/travel/ndc"], loader: routeLoaders.travelNdcHub },
  { prefixes: ["/travel-hotel-aggregator", "/travel/hotel-aggregator", "/travel/markup-rules"], loader: routeLoaders.travelHotelAggregator },
  { prefixes: ["/travel-charter-allotments", "/travel/charter", "/travel/allotments"], loader: routeLoaders.travelCharterAllotments },
  { prefixes: ["/travel-zatca-compliance", "/travel/zatca"], loader: routeLoaders.travelZatcaCompliance },
  { prefixes: ["/travel-vcc-payments", "/travel/vcc"], loader: routeLoaders.travelVccPayments },
  { prefixes: ["/travel-smart-itinerary", "/travel/smart-itinerary", "/travel/ai-itinerary"], loader: routeLoaders.travelSmartItinerary },
  { prefixes: ["/backup-restore", "/backup", "/system-backup"], loader: routeLoaders.backupRestore },
  { prefixes: ["/customers"], loader: routeLoaders.customers },
  { prefixes: ["/users"], loader: routeLoaders.users },
  { prefixes: ["/settings"], loader: routeLoaders.settings },
  { prefixes: ["/print-log"], loader: routeLoaders.printLog },
  { prefixes: ["/hr"], loader: routeLoaders.hr },
  { prefixes: ["/accounting"], loader: routeLoaders.accounting },
  { prefixes: ["/document-print-settings"], loader: routeLoaders.documentPrintSettings },
  { prefixes: ["/returns"], loader: routeLoaders.returns },
  { prefixes: ["/onyx-erp"], loader: routeLoaders.onyxErp },
  { prefixes: ["/licenses"], loader: routeLoaders.licenses },
  { prefixes: ["/sync-center", "/cloud-sync"], loader: routeLoaders.syncCenter },
  { prefixes: ["/expenses"], loader: routeLoaders.expenses },
  { prefixes: ["/inventory"], loader: routeLoaders.inventory },
  { prefixes: ["/branches"], loader: routeLoaders.branches },
  { prefixes: ["/tables"], loader: routeLoaders.tables },
  { prefixes: ["/shifts"], loader: routeLoaders.shifts },
  { prefixes: ["/currencies"], loader: routeLoaders.currencies },
  { prefixes: ["/audit"], loader: routeLoaders.audit },
  { prefixes: ["/recycle-bin", "/travel/recycle-bin"], loader: routeLoaders.recycleBin },
  { prefixes: ["/system-guide"], loader: routeLoaders.systemGuide },
  { prefixes: ["/brochures"], loader: routeLoaders.brochures },
];

export function resolveLoaderForHref(href?: string): ModuleLoader<any> | null {
  if (!href) return null;
  const cleanPath = href.split("?")[0].split("#")[0] || "/";
  if (cleanPath === "/" || cleanPath === "/travel") return routeLoaders.travelDashboard;
  for (const rule of ROUTE_LOADER_RULES) {
    if (rule.prefixes.some((p) => cleanPath === p || cleanPath.startsWith(p + "/"))) {
      return rule.loader;
    }
  }
  return null;
}

export function prefetchRoute(href?: string): void {
  const loader = resolveLoaderForHref(href);
  if (!loader || loadedLoaders.has(loader) || loaderPromiseCache.has(loader)) {
    return;
  }
  void loadWithRetry(loader).catch(() => {});
}

let activeGroupPrefetchToken = 0;

export function prefetchRoutes(hrefs: Array<string | undefined>): void {
  const uniqueLoaders: ModuleLoader<any>[] = [];
  for (const href of hrefs) {
    const loader = resolveLoaderForHref(href);
    if (loader && !loadedLoaders.has(loader) && !loaderPromiseCache.has(loader) && !uniqueLoaders.includes(loader)) {
      uniqueLoaders.push(loader);
    }
  }
  if (uniqueLoaders.length === 0) return;

  const token = ++activeGroupPrefetchToken;
  let index = 0;
  const runNext = () => {
    if (token !== activeGroupPrefetchToken) return;
    const batch = uniqueLoaders.slice(index, index + 2);
    index += 2;
    if (batch.length === 0) return;
    Promise.all(batch.map((loader) => loadWithRetry(loader).catch(() => {}))).finally(() => {
      if (index < uniqueLoaders.length) {
        setTimeout(runNext, 60);
      }
    });
  };
  runNext();
}

let corePrefetchedUserId: number | null = null;

export function prefetchUserCoreRoutes(user?: User | null): void {
  if (!user || corePrefetchedUserId === user.id) return;
  corePrefetchedUserId = user.id;

  const allowed = getEffectiveAllowedModules(user);
  const queue: ModuleLoader<any>[] = [];
  const push = (loader: ModuleLoader<any>) => {
    if (!loadedLoaders.has(loader) && !loaderPromiseCache.has(loader) && !queue.includes(loader)) {
      queue.push(loader);
    }
  };

  if (allowed.includes("sys_travel")) {
    push(routeLoaders.travelDashboard);
    push(routeLoaders.travelDailyOperations);
    push(routeLoaders.travelWizardBooking);
    push(routeLoaders.customers);
    push(routeLoaders.passengers);
  }
  if (allowed.includes("sys_services")) {
    push(routeLoaders.travelBookings);
    push(routeLoaders.travelVisas);
    push(routeLoaders.travelHotels);
  }
  if (allowed.includes("sys_sales")) {
    push(routeLoaders.travelInvoices);
    push(routeLoaders.travelReports);
  }
  if (allowed.includes("sys_accounting")) {
    push(routeLoaders.accounting);
    push(routeLoaders.expenses);
  }
  if (allowed.includes("sys_hr")) {
    push(routeLoaders.hr);
  }
  if (allowed.includes("sys_website")) {
    push(routeLoaders.websiteManagement);
    push(routeLoaders.branchWebsite);
  }
  if (allowed.includes("sys_purchases")) {
    push(routeLoaders.travelProcurement);
    push(routeLoaders.travelSuppliers);
  }
  if (allowed.includes("sys_admin")) {
    push(routeLoaders.settings);
    push(routeLoaders.users);
    push(routeLoaders.currencies);
  }
  if (allowed.includes("sys_enterprise")) {
    push(routeLoaders.travelNotificationsHub);
    push(routeLoaders.whatsappChat);
  }

  if (queue.length === 0) return;

  const scheduleIdle =
    typeof window !== "undefined" && "requestIdleCallback" in window
      ? (cb: () => void) => (window as any).requestIdleCallback(cb, { timeout: 1200 })
      : (cb: () => void) => setTimeout(cb, 350);

  let idx = 0;
  const pump = () => {
    if (idx >= queue.length) return;
    const loader = queue[idx++];
    void loadWithRetry(loader)
      .catch(() => {})
      .finally(() => {
        if (idx < queue.length) {
          setTimeout(() => scheduleIdle(pump), 120);
        }
      });
  };

  setTimeout(() => scheduleIdle(pump), 450);
}
