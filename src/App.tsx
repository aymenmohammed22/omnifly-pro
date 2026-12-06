import React, { Suspense, useEffect, useState, useTransition } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, ProtectedRoute, TransitionPathContext } from "@/components/auth-provider";
import { lazyWithRetry, routeLoaders } from "@/lib/route-loaders";
import NotFound from "@/pages/not-found";
import Login from "@/pages/login";

const TravelDashboardPage = lazyWithRetry(routeLoaders.travelDashboard);
const Pos = lazyWithRetry(routeLoaders.pos);
const Dashboard = lazyWithRetry(routeLoaders.dashboard);
const Products = lazyWithRetry(routeLoaders.products);
const Categories = lazyWithRetry(routeLoaders.categories);
const Orders = lazyWithRetry(routeLoaders.orders);
const Customers = lazyWithRetry(routeLoaders.customers);
const Users = lazyWithRetry(routeLoaders.users);
const Reports = lazyWithRetry(routeLoaders.reports);
const Settings = lazyWithRetry(routeLoaders.settings);
const PrintLog = lazyWithRetry(routeLoaders.printLog);
const HR = lazyWithRetry(routeLoaders.hr);
const Returns = lazyWithRetry(routeLoaders.returns);
const Accounting = lazyWithRetry(routeLoaders.accounting);
const DocumentPrintSettingsPage = lazyWithRetry(routeLoaders.documentPrintSettings);
const OnyxErp = lazyWithRetry(routeLoaders.onyxErp);
const Licenses = lazyWithRetry(routeLoaders.licenses);
const Suppliers = lazyWithRetry(routeLoaders.suppliers);
const Expenses = lazyWithRetry(routeLoaders.expenses);
const Inventory = lazyWithRetry(routeLoaders.inventory);
const Branches = lazyWithRetry(routeLoaders.branches);
const Tables = lazyWithRetry(routeLoaders.tables);
const Shifts = lazyWithRetry(routeLoaders.shifts);
const Currencies = lazyWithRetry(routeLoaders.currencies);
const Audit = lazyWithRetry(routeLoaders.audit);
const SystemGuidePage = lazyWithRetry(routeLoaders.systemGuide);
const BrochuresPage = lazyWithRetry(routeLoaders.brochures);
const BackupRestorePage = lazyWithRetry(routeLoaders.backupRestore);
const CashierStatement = lazyWithRetry(routeLoaders.cashierStatement);
const PassengersPage = lazyWithRetry(routeLoaders.passengers);
const TravelBookingsPage = lazyWithRetry(routeLoaders.travelBookings);
const TravelVisasPage = lazyWithRetry(routeLoaders.travelVisas);
const TravelHotelsPage = lazyWithRetry(routeLoaders.travelHotels);
const TravelDocumentsPage = lazyWithRetry(routeLoaders.travelDocuments);
const TravelAirlinesPage = lazyWithRetry(routeLoaders.travelAirlines);
const TravelAirportsPage = lazyWithRetry(routeLoaders.travelAirports);
const TravelHotelsDbPage = lazyWithRetry(routeLoaders.travelHotelsDb);
const TravelRefundsPage = lazyWithRetry(routeLoaders.travelRefunds);
const TravelModificationsPage = lazyWithRetry(routeLoaders.travelModifications);
const TravelPackagesPage = lazyWithRetry(routeLoaders.travelPackages);
const TravelTransportPage = lazyWithRetry(routeLoaders.travelTransport);
const TravelBusTicketsPage = lazyWithRetry(routeLoaders.travelBusTickets);
const TravelInsurancePage = lazyWithRetry(routeLoaders.travelInsurance);
const TravelSuppliersPage = lazyWithRetry(routeLoaders.travelSuppliers);
const TravelInvoicesPage = lazyWithRetry(routeLoaders.travelInvoices);
const TravelQuotationsPage = lazyWithRetry(routeLoaders.travelQuotations);
const TravelProcurementPage = lazyWithRetry(routeLoaders.travelProcurement);
const TravelCommissionsPage = lazyWithRetry(routeLoaders.travelCommissions);
const TravelReportsPage = lazyWithRetry(routeLoaders.travelReports);
const TravelDailyOperationsPage = lazyWithRetry(routeLoaders.travelDailyOperations);
const TravelTasksPage = lazyWithRetry(routeLoaders.travelTasks);
const TravelSettingsPage = lazyWithRetry(routeLoaders.travelSettings);
const TravelWizardBookingPage = lazyWithRetry(routeLoaders.travelWizardBooking);
const TravelApprovalsPage = lazyWithRetry(routeLoaders.travelApprovals);
const TravelBranchesHubPage = lazyWithRetry(routeLoaders.travelBranchesHub);
const TravelManagerDashboardPage = lazyWithRetry(routeLoaders.travelManagerDashboard);
const TravelGdsTerminalPage = lazyWithRetry(routeLoaders.travelGdsTerminal);
const TravelB2bPortalPage = lazyWithRetry(routeLoaders.travelB2bPortal);
const TravelB2cPortalPage = lazyWithRetry(routeLoaders.travelB2cPortal);
const TravelBspReconciliationPage = lazyWithRetry(routeLoaders.travelBspReconciliation);
const TravelNotificationsHubPage = lazyWithRetry(routeLoaders.travelNotificationsHub);
const TravelAtbPrintingPage = lazyWithRetry(routeLoaders.travelAtbPrinting);
const TravelNdcHubPage = lazyWithRetry(routeLoaders.travelNdcHub);
const TravelHotelAggregatorPage = lazyWithRetry(routeLoaders.travelHotelAggregator);
const TravelCharterAllotmentsPage = lazyWithRetry(routeLoaders.travelCharterAllotments);
const TravelZatcaCompliancePage = lazyWithRetry(routeLoaders.travelZatcaCompliance);
const TravelVccPaymentsPage = lazyWithRetry(routeLoaders.travelVccPayments);
const TravelSmartItineraryPage = lazyWithRetry(routeLoaders.travelSmartItinerary);
const CustomerPortalPage = lazyWithRetry(routeLoaders.customerPortal);
const WebsiteManagementPage = lazyWithRetry(routeLoaders.websiteManagement);
const BranchWebsitePage = lazyWithRetry(routeLoaders.branchWebsite);
const SyncCenterPage = lazyWithRetry(routeLoaders.syncCenter);
const RecycleBinPage = lazyWithRetry(routeLoaders.recycleBin);
const WhatsAppChatPage = lazyWithRetry(routeLoaders.whatsappChat);
const TravelEmbassiesPage = lazyWithRetry(routeLoaders.travelEmbassies);
const MainServerSettingsPage = lazyWithRetry(routeLoaders.mainServerSettings);
const DeviceManagementPage = lazyWithRetry(routeLoaders.deviceManagement);
const ClientPortalAppPage = lazyWithRetry(routeLoaders.clientPortalApp);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 5 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
      refetchOnMount: false,
      refetchOnReconnect: false,
      retry: 1,
    },
  },
});

function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50" dir="rtl">
      <div className="flex flex-col items-center gap-3 text-slate-600">
        <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
        <span className="text-xs font-bold">جاري تحميل الشاشة...</span>
      </div>
    </div>
  );
}

function Router() {
  const [rawLocation] = useLocation();
  const [displayLocation, setDisplayLocation] = useState(rawLocation);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (rawLocation !== displayLocation) {
      startTransition(() => {
        setDisplayLocation(rawLocation);
      });
    }
  }, [rawLocation, displayLocation]);

  return (
    <TransitionPathContext.Provider value={displayLocation}>
      {isPending && (
        <div
          className="fixed top-0 inset-x-0 z-[9999] h-[3px] bg-blue-100/80 overflow-hidden pointer-events-none"
          aria-hidden="true"
        >
          <div className="h-full w-full bg-gradient-to-r from-blue-600 via-sky-400 to-blue-600 animate-pulse" />
        </div>
      )}
      <Suspense fallback={<PageLoader />}>
        <Switch location={displayLocation}>
      {/* Public Client Travel Website & Booking Portal (Global + Multi-Tenant) */}
      <Route path="/portal" component={CustomerPortalPage} />
      <Route path="/portal/:tenantCode" component={CustomerPortalPage} />
      <Route path="/site/:tenantCode" component={CustomerPortalPage} />
      <Route path="/online" component={CustomerPortalPage} />
      <Route path="/booking" component={CustomerPortalPage} />
      <Route path="/website" component={CustomerPortalPage} />

      {/* Admin Website CMS & Bookings Management */}
      <Route path="/website-management">
        <ProtectedRoute requireAdmin><WebsiteManagementPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/website-management">
        <ProtectedRoute requireAdmin><WebsiteManagementPage /></ProtectedRoute>
      </Route>
      <Route path="/branch-website">
        <ProtectedRoute requireAdmin><BranchWebsitePage /></ProtectedRoute>
      </Route>
      <Route path="/travel/branch-website">
        <ProtectedRoute requireAdmin><BranchWebsitePage /></ProtectedRoute>
      </Route>

      <Route path="/login" component={Login} />
      <Route path="/client" component={ClientPortalAppPage} />
      <Route path="/travel-dashboard">
        <ProtectedRoute requireAdmin><TravelDashboardPage /></ProtectedRoute>
      </Route>
      <Route path="/travel">
        <ProtectedRoute requireAdmin><TravelDashboardPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/dashboard">
        <ProtectedRoute requireAdmin><TravelDashboardPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-operations">
        <ProtectedRoute requireAdmin><TravelDailyOperationsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/operations">
        <ProtectedRoute requireAdmin><TravelDailyOperationsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-tasks">
        <ProtectedRoute requireAdmin><TravelTasksPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/tasks">
        <ProtectedRoute requireAdmin><TravelTasksPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-settings">
        <ProtectedRoute requireAdmin><TravelSettingsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/settings">
        <ProtectedRoute requireAdmin><TravelSettingsPage /></ProtectedRoute>
      </Route>
      <Route path="/passengers">
        <ProtectedRoute requireAdmin><PassengersPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/passengers">
        <ProtectedRoute requireAdmin><PassengersPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-documents">
        <ProtectedRoute requireAdmin><TravelDocumentsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/documents">
        <ProtectedRoute requireAdmin><TravelDocumentsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-airlines">
        <ProtectedRoute requireAdmin><TravelAirlinesPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/airlines">
        <ProtectedRoute requireAdmin><TravelAirlinesPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-airports">
        <ProtectedRoute requireAdmin><TravelAirportsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/airports">
        <ProtectedRoute requireAdmin><TravelAirportsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-hotels-db">
        <ProtectedRoute requireAdmin><TravelHotelsDbPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/hotels-db">
        <ProtectedRoute requireAdmin><TravelHotelsDbPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/hotels-catalog">
        <ProtectedRoute requireAdmin><TravelHotelsDbPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-bookings">
        <ProtectedRoute requireAdmin><TravelBookingsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/bookings">
        <ProtectedRoute requireAdmin><TravelBookingsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-wizard">
        <ProtectedRoute requireAdmin><TravelWizardBookingPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/wizard">
        <ProtectedRoute requireAdmin><TravelWizardBookingPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-approvals">
        <ProtectedRoute requireAdmin><TravelApprovalsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/approvals">
        <ProtectedRoute requireAdmin><TravelApprovalsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-branches-hub">
        <ProtectedRoute requireAdmin><TravelBranchesHubPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/branches">
        <ProtectedRoute requireAdmin><TravelBranchesHubPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/branches-hub">
        <ProtectedRoute requireAdmin><TravelBranchesHubPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-manager-dashboard">
        <ProtectedRoute requireAdmin><TravelManagerDashboardPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/manager">
        <ProtectedRoute requireAdmin><TravelManagerDashboardPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/manager-dashboard">
        <ProtectedRoute requireAdmin><TravelManagerDashboardPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-refunds">
        <ProtectedRoute requireAdmin><TravelRefundsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/refunds">
        <ProtectedRoute requireAdmin><TravelRefundsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-modifications">
        <ProtectedRoute requireAdmin><TravelModificationsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/modifications">
        <ProtectedRoute requireAdmin><TravelModificationsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-visas">
        <ProtectedRoute requireAdmin><TravelVisasPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/visas">
        <ProtectedRoute requireAdmin><TravelVisasPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-hotels">
        <ProtectedRoute requireAdmin><TravelHotelsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/hotels">
        <ProtectedRoute requireAdmin><TravelHotelsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-tours">
        <ProtectedRoute requireAdmin><TravelPackagesPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/tours">
        <ProtectedRoute requireAdmin><TravelPackagesPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-packages">
        <ProtectedRoute requireAdmin><TravelPackagesPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/packages">
        <ProtectedRoute requireAdmin><TravelPackagesPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-transport">
        <ProtectedRoute requireAdmin><TravelTransportPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/transport">
        <ProtectedRoute requireAdmin><TravelTransportPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-bus-tickets">
        <ProtectedRoute requireAdmin><TravelBusTicketsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/bus-tickets">
        <ProtectedRoute requireAdmin><TravelBusTicketsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-bus-bookings">
        <ProtectedRoute requireAdmin><TravelBusTicketsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/bus-bookings">
        <ProtectedRoute requireAdmin><TravelBusTicketsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/buses">
        <ProtectedRoute requireAdmin><TravelBusTicketsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-insurance">
        <ProtectedRoute requireAdmin><TravelInsurancePage /></ProtectedRoute>
      </Route>
      <Route path="/travel/insurance">
        <ProtectedRoute requireAdmin><TravelInsurancePage /></ProtectedRoute>
      </Route>
      <Route path="/travel-suppliers">
        <ProtectedRoute requireAdmin><TravelSuppliersPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/suppliers">
        <ProtectedRoute requireAdmin><TravelSuppliersPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-invoices">
        <ProtectedRoute requireAdmin><TravelInvoicesPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/invoices">
        <ProtectedRoute requireAdmin><TravelInvoicesPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-quotations">
        <ProtectedRoute requireAdmin><TravelQuotationsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/quotations">
        <ProtectedRoute requireAdmin><TravelQuotationsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-procurement">
        <ProtectedRoute requireAdmin><TravelProcurementPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/procurement">
        <ProtectedRoute requireAdmin><TravelProcurementPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-commissions">
        <ProtectedRoute requireAdmin><TravelCommissionsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/commissions">
        <ProtectedRoute requireAdmin><TravelCommissionsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-reports">
        <ProtectedRoute requireAdmin><TravelReportsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/reports">
        <ProtectedRoute requireAdmin><TravelReportsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-customer-statement">
        <ProtectedRoute requireAdmin><CashierStatement /></ProtectedRoute>
      </Route>
      <Route path="/travel/customer-statement">
        <ProtectedRoute requireAdmin><CashierStatement /></ProtectedRoute>
      </Route>
      <Route path="/travel/sales-statement">
        <ProtectedRoute requireAdmin><CashierStatement /></ProtectedRoute>
      </Route>
      <Route path="/travel-gds-terminal">
        <ProtectedRoute requireAdmin><TravelGdsTerminalPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/gds">
        <ProtectedRoute requireAdmin><TravelGdsTerminalPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/gds-terminal">
        <ProtectedRoute requireAdmin><TravelGdsTerminalPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-b2b-portal">
        <ProtectedRoute requireAdmin><TravelB2bPortalPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/b2b">
        <ProtectedRoute requireAdmin><TravelB2bPortalPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/b2b-portal">
        <ProtectedRoute requireAdmin><TravelB2bPortalPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-b2c-portal">
        <ProtectedRoute requireAdmin><TravelB2cPortalPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/b2c">
        <ProtectedRoute requireAdmin><TravelB2cPortalPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/b2c-portal">
        <ProtectedRoute requireAdmin><TravelB2cPortalPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-bsp-reconciliation">
        <ProtectedRoute requireAdmin><TravelBspReconciliationPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/bsp">
        <ProtectedRoute requireAdmin><TravelBspReconciliationPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/bsp-reconciliation">
        <ProtectedRoute requireAdmin><TravelBspReconciliationPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-notifications-hub">
        <ProtectedRoute requireAdmin><TravelNotificationsHubPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/notifications">
        <ProtectedRoute requireAdmin><TravelNotificationsHubPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/notifications-hub">
        <ProtectedRoute requireAdmin><TravelNotificationsHubPage /></ProtectedRoute>
      </Route>
      <Route path="/whatsapp">
        <ProtectedRoute requireAdmin><TravelNotificationsHubPage /></ProtectedRoute>
      </Route>
      <Route path="/whatsapp-hub">
        <ProtectedRoute requireAdmin><TravelNotificationsHubPage /></ProtectedRoute>
      </Route>
      <Route path="/whatsapp-chat">
        <ProtectedRoute requireAdmin><WhatsAppChatPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/whatsapp-chat">
        <ProtectedRoute requireAdmin><WhatsAppChatPage /></ProtectedRoute>
      </Route>
      <Route path="/notifications">
        <ProtectedRoute requireAdmin><TravelNotificationsHubPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-atb-printing">
        <ProtectedRoute requireAdmin><TravelAtbPrintingPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/atb-printing">
        <ProtectedRoute requireAdmin><TravelAtbPrintingPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/atb">
        <ProtectedRoute requireAdmin><TravelAtbPrintingPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-ndc-hub">
        <ProtectedRoute requireAdmin><TravelNdcHubPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/ndc">
        <ProtectedRoute requireAdmin><TravelNdcHubPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-hotel-aggregator">
        <ProtectedRoute requireAdmin><TravelHotelAggregatorPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/hotel-aggregator">
        <ProtectedRoute requireAdmin><TravelHotelAggregatorPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/markup-rules">
        <ProtectedRoute requireAdmin><TravelHotelAggregatorPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-charter-allotments">
        <ProtectedRoute requireAdmin><TravelCharterAllotmentsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/charter">
        <ProtectedRoute requireAdmin><TravelCharterAllotmentsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/allotments">
        <ProtectedRoute requireAdmin><TravelCharterAllotmentsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-zatca-compliance">
        <ProtectedRoute requireAdmin><TravelZatcaCompliancePage /></ProtectedRoute>
      </Route>
      <Route path="/travel/zatca">
        <ProtectedRoute requireAdmin><TravelZatcaCompliancePage /></ProtectedRoute>
      </Route>
      <Route path="/travel-vcc-payments">
        <ProtectedRoute requireAdmin><TravelVccPaymentsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/vcc">
        <ProtectedRoute requireAdmin><TravelVccPaymentsPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-smart-itinerary">
        <ProtectedRoute requireAdmin><TravelSmartItineraryPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/smart-itinerary">
        <ProtectedRoute requireAdmin><TravelSmartItineraryPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/ai-itinerary">
        <ProtectedRoute requireAdmin><TravelSmartItineraryPage /></ProtectedRoute>
      </Route>
      <Route path="/backup-restore">
        <ProtectedRoute requireAdmin><BackupRestorePage /></ProtectedRoute>
      </Route>
      <Route path="/backup">
        <ProtectedRoute requireAdmin><BackupRestorePage /></ProtectedRoute>
      </Route>
      <Route path="/system-backup">
        <ProtectedRoute requireAdmin><BackupRestorePage /></ProtectedRoute>
      </Route>
      <Route path="/reports/cashier-statement">
        <ProtectedRoute requireAdmin><CashierStatement /></ProtectedRoute>
      </Route>
      <Route path="/pos">
        <ProtectedRoute><TravelWizardBookingPage /></ProtectedRoute>
      </Route>
      <Route path="/dashboard">
        <ProtectedRoute requireAdmin><TravelDashboardPage /></ProtectedRoute>
      </Route>
      <Route path="/products">
        <ProtectedRoute requireAdmin><TravelBookingsPage /></ProtectedRoute>
      </Route>
      <Route path="/categories">
        <ProtectedRoute requireAdmin><TravelAirlinesPage /></ProtectedRoute>
      </Route>
      <Route path="/orders">
        <ProtectedRoute requireAdmin><TravelInvoicesPage /></ProtectedRoute>
      </Route>
      <Route path="/customers">
        <ProtectedRoute requireAdmin><Customers /></ProtectedRoute>
      </Route>
      <Route path="/users">
        <ProtectedRoute requireAdmin><Users /></ProtectedRoute>
      </Route>
      <Route path="/reports">
        <ProtectedRoute requireAdmin><TravelReportsPage /></ProtectedRoute>
      </Route>
      <Route path="/settings">
        <ProtectedRoute requireAdmin><Settings /></ProtectedRoute>
      </Route>
      <Route path="/print-log">
        <ProtectedRoute requireAdmin><PrintLog /></ProtectedRoute>
      </Route>
      <Route path="/hr">
        <ProtectedRoute requireAdmin><HR /></ProtectedRoute>
      </Route>
      <Route path="/accounting">
        <ProtectedRoute requireAdmin><Accounting /></ProtectedRoute>
      </Route>
      <Route path="/document-print-settings">
        <ProtectedRoute requireAdmin><DocumentPrintSettingsPage /></ProtectedRoute>
      </Route>
      <Route path="/returns">
        <ProtectedRoute requireAdmin><Returns /></ProtectedRoute>
      </Route>
      <Route path="/onyx-erp">
        <ProtectedRoute requireAdmin><OnyxErp /></ProtectedRoute>
      </Route>
      <Route path="/licenses">
        <ProtectedRoute requireDeveloper><Licenses /></ProtectedRoute>
      </Route>
      <Route path="/sync-center">
        <ProtectedRoute requireAdmin><SyncCenterPage /></ProtectedRoute>
      </Route>
      <Route path="/cloud-sync">
        <ProtectedRoute requireAdmin><SyncCenterPage /></ProtectedRoute>
      </Route>
      <Route path="/suppliers">
        <ProtectedRoute requireAdmin><TravelSuppliersPage /></ProtectedRoute>
      </Route>
      <Route path="/purchases">
        <ProtectedRoute requireAdmin><TravelProcurementPage /></ProtectedRoute>
      </Route>
      <Route path="/expenses">
        <ProtectedRoute requireAdmin><Expenses /></ProtectedRoute>
      </Route>
      <Route path="/inventory">
        <ProtectedRoute requireAdmin><Inventory /></ProtectedRoute>
      </Route>
      <Route path="/branches">
        <ProtectedRoute requireAdmin><Branches /></ProtectedRoute>
      </Route>
      <Route path="/tables">
        <ProtectedRoute requireAdmin><Tables /></ProtectedRoute>
      </Route>
      <Route path="/shifts">
        <ProtectedRoute requireAdmin><Shifts /></ProtectedRoute>
      </Route>
      <Route path="/currencies">
        <ProtectedRoute requireAdmin><Currencies /></ProtectedRoute>
      </Route>
      <Route path="/audit">
        <ProtectedRoute requireAdmin><Audit /></ProtectedRoute>
      </Route>
      <Route path="/recycle-bin">
        <ProtectedRoute requireAdmin><RecycleBinPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/recycle-bin">
        <ProtectedRoute requireAdmin><RecycleBinPage /></ProtectedRoute>
      </Route>
      <Route path="/travel-embassies">
        <ProtectedRoute requireAdmin><TravelEmbassiesPage /></ProtectedRoute>
      </Route>
      <Route path="/travel/embassies">
        <ProtectedRoute requireAdmin><TravelEmbassiesPage /></ProtectedRoute>
      </Route>
      <Route path="/main-server-settings">
        <ProtectedRoute requireAdmin><MainServerSettingsPage /></ProtectedRoute>
      </Route>
      <Route path="/device-management">
        <ProtectedRoute requireAdmin><DeviceManagementPage /></ProtectedRoute>
      </Route>
      <Route path="/system-guide">
        <ProtectedRoute><SystemGuidePage /></ProtectedRoute>
      </Route>
      <Route path="/brochures">
        <ProtectedRoute><BrochuresPage /></ProtectedRoute>
      </Route>
      <Route path="/">
        {typeof window !== "undefined" && (window.location.hostname.includes("netlify.app") || window.location.hostname.includes("netlify.com") || window.location.search.includes("mode=portal") || window.location.search.includes("portal=1")) ? (
          <CustomerPortalPage />
        ) : (
          <ProtectedRoute requireAdmin><TravelDashboardPage /></ProtectedRoute>
        )}
      </Route>
      <Route component={NotFound} />
    </Switch>
    </Suspense>
    </TransitionPathContext.Provider>
  );
}

import { LicenseExpiryBanner } from "@/components/LicenseExpiryBanner";
import { CloudSyncDisconnectModal } from "@/components/CloudSyncDisconnectModal";
import { LanClientMonitor } from "@/components/LanClientMonitor";

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || "حدث خطأ غير متوقع في الواجهة" };
  }

  componentDidCatch(error: Error) {
    const msg = String(error?.message || "");
    const isStaleChunkOrHookMismatch =
      msg.includes("useContext") ||
      msg.includes("Invalid hook call") ||
      msg.includes("dynamically imported module") ||
      msg.includes("Failed to fetch");

    if (typeof window !== "undefined" && isStaleChunkOrHookMismatch) {
      try {
        const key = "omnifly_hook_reload_at";
        const lastReload = Number(sessionStorage.getItem(key) || "0");
        if (!lastReload || Date.now() - lastReload > 5000) {
          sessionStorage.setItem(key, String(Date.now()));
          console.warn("[OmniFly UI] Refreshing page to sync updated app modules...");
          window.location.reload();
          return;
        }
      } catch {}
    }
    console.error("[OmniFly UI ErrorBoundary]", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="min-h-screen bg-slate-100 flex items-center justify-center p-6 font-sans"
          dir="rtl"
        >
          <div className="max-w-md w-full bg-white rounded-3xl shadow-xl border border-slate-200 p-6 text-center space-y-4">
            <h2 className="text-lg font-black text-slate-900">
              تعذر عرض الصفحة مؤقتاً
            </h2>
            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              {this.state.message}
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black"
              >
                إعادة تحميل الصفحة
              </button>
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, message: "" })}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-50"
              >
                إعادة المحاولة
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <WouterRouter base={((import.meta as any).env?.BASE_URL || "").replace(/\/$/, "")}>
            <AuthProvider>
              <LicenseExpiryBanner />
              <CloudSyncDisconnectModal />
              <LanClientMonitor />
              <Router />
            </AuthProvider>
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}

export default App;
