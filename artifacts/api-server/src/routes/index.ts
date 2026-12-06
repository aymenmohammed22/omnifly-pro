import { Router } from "express";
import { deleteSession, getSessionInfo, getTenantDb, isLocalDesktopMode, masterDb } from "../lib/sqlite";
import { runWithTenant } from "../lib/tenant-context";
import { startHybridSyncScheduler } from "../lib/sync-engine";
import { startLanNetworkServices } from "../lib/lan-network";
import accountingRouter from "./accounting";
import adminRouter from "./admin";
import auditRouter from "./audit";
import authRouter from "./auth";
import backupRouter from "./backup";
import branchesRouter from "./branches";
import cashierStatementRouter from "./cashier-statement";
import categoriesRouter from "./categories";
import customersRouter from "./customers";
import dashboardRouter from "./dashboard";
import documentPrintSettingsRouter from "./document-print-settings";
import employeesRouter from "./employees";
import esaalatRouter from "./esaalat";
import expensesRouter from "./expenses";
import healthRouter from "./health";
import hrRouter from "./hr";
import hybridSyncRouter from "./hybrid-sync";
import inventoryRouter from "./inventory";
import kdsRouter from "./kds";
import lanRouter from "./lan";
import licensesRouter from "./licenses";
import onyxRouter from "./onyx";
import ordersRouter from "./orders";
import printConfigRouter from "./print-config";
import printLogRouter from "./print-log";
import printerSettingsRouter from "./printer-settings";
import printersRouter from "./printers";
import productsRouter from "./products";
import purchasesRouter from "./purchases";
import recipesRouter from "./recipes";
import recycleBinRouter from "./recycle-bin";
import reportsRouter from "./reports";
import returnsRouter from "./returns";
import safesRouter from "./safes";
import settingsRouter from "./settings";
import shiftsRouter from "./shifts";
import suppliersRouter from "./suppliers";
import systemRouter from "./system";
import tablesRouter from "./tables";
import travelAdvancedRouter from "./travel-advanced";
import travelAtbRouter from "./travel-atb";
import travelBspRouter from "./travel-bsp";
import travelExtendedRouter from "./travel-extended";
import travelGdsRouter from "./travel-gds";
import travelNotificationsRouter from "./travel-notifications";
import travelPortalsRouter from "./travel-portals";
import travelRouter from "./travel";
import travelVisaEngineRouter from "./travel-visa-engine";
import usersRouter from "./users";
import websiteBranchesRouter from "./website-branches";
import whatsappChatRouter from "./whatsapp-chat";
import whatsappServiceRouter from "./whatsapp-service";

const router = Router();

function resolvePublicWebsiteTenantId(req: any): { tenantId: number | null; explicitRequested: boolean } {
  try {
    const rawTenant =
      req.query?.tenant ||
      req.query?.t ||
      req.headers?.["x-tenant-id"] ||
      req.headers?.["x-tenant-code"];

    if (rawTenant !== undefined && String(rawTenant).trim() !== "") {
      const val = String(rawTenant).trim();
      if (/^\d+$/.test(val)) {
        const numId = Number(val);
        const found = masterDb.prepare("SELECT id FROM cloud_tenants WHERE id = ?").get(numId) as { id: number } | undefined;
        if (found?.id) return { tenantId: found.id, explicitRequested: true };
        return { tenantId: numId === 1 ? 1 : null, explicitRequested: true };
      }
      if (val.length >= 2) {
        const found = masterDb
          .prepare("SELECT id FROM cloud_tenants WHERE UPPER(tenant_code) = UPPER(?)")
          .get(val) as { id: number } | undefined;
        if (found?.id) return { tenantId: found.id, explicitRequested: true };
        if (isLocalDesktopMode() && val.toUpperCase() === "OMNI-MAIN") {
          return { tenantId: 1, explicitRequested: true };
        }
        return { tenantId: null, explicitRequested: true };
      }
    }

    // Match custom domain or subdomain configured for a tenant
    const rawHost = String(req.headers?.["x-forwarded-host"] || req.headers?.host || "").split(":")[0].toLowerCase().trim();
    if (rawHost && rawHost.includes(".")) {
      const firstLabel = rawHost.split(".")[0];
      const isPlatformHost = ["localhost", "127", "ais-dev", "ais-pre"].some((p) => rawHost.startsWith(p));

      if (firstLabel && !["www", "localhost", "127", "ais-dev", "ais-pre"].some((p) => firstLabel.startsWith(p))) {
        const found = masterDb
          .prepare("SELECT id FROM cloud_tenants WHERE LOWER(tenant_code) = LOWER(?)")
          .get(firstLabel) as { id: number } | undefined;
        if (found?.id) return { tenantId: found.id, explicitRequested: true };
      }

      if (!isPlatformHost) {
        const allTenants = masterDb
          .prepare("SELECT id FROM cloud_tenants WHERE id > 1")
          .all() as Array<{ id: number }>;
        for (const t of allTenants) {
          try {
            const tDb = getTenantDb(t.id, true);
            const row = tDb
              .prepare("SELECT custom_domain, subdomain FROM website_settings WHERE id = 1")
              .get() as { custom_domain?: string; subdomain?: string } | undefined;
            const cd = String(row?.custom_domain || "").trim().toLowerCase();
            const sd = String(row?.subdomain || "").trim().toLowerCase();
            if ((cd && (rawHost === cd || rawHost === `www.${cd}`)) || (sd && firstLabel === sd)) {
              return { tenantId: t.id, explicitRequested: true };
            }
          } catch {}
        }
      }
    }
  } catch {}
  return { tenantId: 1, explicitRequested: false };
}

const PUBLIC_EXACT_ROUTES = new Set<string>([
  "GET /health",
  "POST /auth/login",
  "POST /auth/logout",
  "POST /auth/change-password",
  "GET /sync/config-public",
  "GET /license/status",
  "GET /licenses/device-info",
  "GET /licenses/active",
  "POST /licenses/inspect-code",
  "POST /licenses/activate-with-code",
  "POST /branches/inspect-branch-code",
  "GET /settings",
  "GET /settings/business-day",
  "POST /whatsapp/webhook/4whatsapp",
  "GET /lan/server-info",
  "GET /lan/events",
  "POST /lan/devices/join-request",
  "GET /lan/devices/pairing-status",
  "POST /lan/devices/verify-pair",
  "POST /lan/devices/heartbeat",
  "GET /lan/client/download-package",
]);

function isPublicApiRoute(method: string, reqPath: string): boolean {
  const cleanPath = reqPath.replace(/\/+$/, "") || "/";
  if (PUBLIC_EXACT_ROUTES.has(`${method.toUpperCase()} ${cleanPath}`)) return true;
  if (cleanPath === "/public/website" || cleanPath.startsWith("/public/website/")) return true;
  if (cleanPath === "/public/esaalat" || cleanPath.startsWith("/public/esaalat/")) return true;
  return false;
}

function isInternalSyncRoute(method: string, reqPath: string): boolean {
  const cleanPath = reqPath.replace(/\/+$/, "") || "/";
  if (cleanPath.startsWith("/cloud/")) return true;
  if (method.toUpperCase() === "POST" && cleanPath === "/sync/bootstrap-local") return true;
  return false;
}

// Central 4-Tier Security & Multi-Tenant Isolation Gate
router.use((req, res, next) => {
  const method = (req.method || "GET").toUpperCase();
  const reqPath = req.path || "/";
  const isPublicWebsiteOrEsaalat =
    reqPath.startsWith("/public/website") || reqPath.startsWith("/public/esaalat");

  const authHeader = req.headers?.authorization;
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const sInfo = token ? getSessionInfo(token) : undefined;

  // 1. Tier 1: Explicitly classified public routes
  if (isPublicApiRoute(method, reqPath)) {
    if (isPublicWebsiteOrEsaalat) {
      if (!isLocalDesktopMode()) {
        const resolved = resolvePublicWebsiteTenantId(req);
        if (resolved.tenantId === null) {
          res.status(404).json({ error: "بوابة المؤسسة غير موجودة أو غير مفعلة" });
          return;
        }
        const effectivePublicTenantId =
          !resolved.explicitRequested && sInfo?.tenantId && sInfo.tenantId > 1
            ? sInfo.tenantId
            : resolved.tenantId;
        if (effectivePublicTenantId > 1) {
          runWithTenant(effectivePublicTenantId, () => next(), sInfo ? { userId: sInfo.userId, username: sInfo.username } : undefined);
          return;
        }
      }
      next();
      return;
    }

    if (sInfo?.userId) {
      const boundTenant = !isLocalDesktopMode() && sInfo.tenantId > 1 ? sInfo.tenantId : 1;
      runWithTenant(boundTenant, () => next(), { userId: sInfo.userId, username: sInfo.username });
      return;
    }
    next();
    return;
  }

  // 2. Tier 2: Internal machine sync / device bootstrap routes (verified via x-sync-token or bootstrap credentials)
  if (isInternalSyncRoute(method, reqPath)) {
    if (sInfo?.userId) {
      const boundTenant = !isLocalDesktopMode() && sInfo.tenantId > 1 ? sInfo.tenantId : 1;
      runWithTenant(boundTenant, () => next(), { userId: sInfo.userId, username: sInfo.username });
      return;
    }
    next();
    return;
  }

  // 3. Tier 3 & 4: Default-Deny Protected & Administrative API Gate
  if (!token || !sInfo?.userId) {
    res.status(401).json({
      error: "غير مصرح - يرجى تسجيل الدخول أو تجديد الجلسة",
      code: token ? "session_expired" : "unauthorized",
    });
    return;
  }

  // Reject remotely terminated LAN client sessions & disabled/revoked client devices
  try {
    const lanSess = masterDb
      .prepare("SELECT status FROM lan_device_sessions WHERE token = ?")
      .get(token) as { status?: string } | undefined;
    if (lanSess && lanSess.status === "revoked") {
      deleteSession(token);
      res.status(401).json({
        error: "تم إنهاء جلستك عن بُعد بواسطة مدير النظام",
        code: "session_revoked",
      });
      return;
    }

    const reqLanDevId = String(req.headers?.["x-lan-device-id"] || "").trim().toUpperCase();
    if (reqLanDevId) {
      const lanDev = masterDb
        .prepare("SELECT status FROM lan_devices WHERE UPPER(device_id) = ?")
        .get(reqLanDevId) as { status?: string } | undefined;
      if (lanDev && (lanDev.status === "disabled" || lanDev.status === "revoked")) {
        deleteSession(token);
        res.status(403).json({
          error:
            lanDev.status === "revoked"
              ? "تم إلغاء اعتماد هذا الجهاز من قبل المدير"
              : "هذا الجهاز معطل حالياً من لوحة إدارة الأجهزة",
          code: lanDev.status === "revoked" ? "device_revoked" : "device_disabled",
        });
        return;
      }
    }
  } catch {}

  let masterUser: { id: number; username: string; role: string; active: number; tenant_id?: number } | undefined;
  try {
    masterUser = masterDb
      .prepare("SELECT id, username, role, active, COALESCE(tenant_id, 1) as tenant_id FROM users WHERE id = ?")
      .get(sInfo.userId) as any;
  } catch {}

  if (!masterUser || !masterUser.active) {
    res.status(401).json({ error: "حساب المستخدم غير نشط أو انتهت صلاحية الجلسة", code: "unauthorized" });
    return;
  }

  const isDev = masterUser.role === "developer" || masterUser.username?.toLowerCase() === "developer";
  let effectiveTenantId = isLocalDesktopMode() ? 1 : Number(sInfo.tenantId || masterUser.tenant_id || 1);

  // Reject cross-tenant header spoofing from non-developer users
  const headerTenantRaw = req.headers?.["x-tenant-id"] || req.headers?.["x-tenant-code"];
  if (headerTenantRaw !== undefined && String(headerTenantRaw).trim() !== "") {
    const rawVal = String(headerTenantRaw).trim();
    let requestedTenantId: number | null = null;
    if (/^\d+$/.test(rawVal)) {
      requestedTenantId = Number(rawVal);
    } else {
      const tRow = masterDb
        .prepare("SELECT id FROM cloud_tenants WHERE UPPER(tenant_code) = UPPER(?)")
        .get(rawVal) as { id: number } | undefined;
      requestedTenantId = tRow?.id ?? (isLocalDesktopMode() && rawVal.toUpperCase() === "OMNI-MAIN" ? 1 : null);
    }
    if (!isDev) {
      if (requestedTenantId === null || requestedTenantId !== effectiveTenantId) {
        res.status(403).json({
          error: "غير مصرح بالوصول إلى بيانات مؤسسة أخرى",
          code: "tenant_forbidden",
        });
        return;
      }
    } else if (!isLocalDesktopMode() && requestedTenantId && requestedTenantId > 0) {
      effectiveTenantId = requestedTenantId;
    }
  }

  runWithTenant(effectiveTenantId, () => next(), {
    userId: sInfo.userId,
    username: sInfo.username || masterUser.username,
  });
});

router.use(hybridSyncRouter);
router.use(accountingRouter);
router.use(adminRouter);
router.use(auditRouter);
router.use(authRouter);
router.use(backupRouter);
router.use(branchesRouter);
router.use(cashierStatementRouter);
router.use(categoriesRouter);
router.use(customersRouter);
router.use(dashboardRouter);
router.use(documentPrintSettingsRouter);
router.use(employeesRouter);
router.use(esaalatRouter);

router.use(expensesRouter);
router.use(healthRouter);
router.use(hrRouter);
router.use(inventoryRouter);
router.use(kdsRouter);
router.use(lanRouter);
router.use(licensesRouter);
router.use(onyxRouter);
router.use(ordersRouter);
router.use(printConfigRouter);
router.use(printLogRouter);
router.use(printerSettingsRouter);
router.use(printersRouter);
router.use(productsRouter);
router.use(purchasesRouter);
router.use(recipesRouter);
router.use(recycleBinRouter);
router.use(reportsRouter);
router.use(returnsRouter);
router.use(safesRouter);
router.use(settingsRouter);
router.use(shiftsRouter);
router.use(suppliersRouter);
router.use(systemRouter);
router.use(tablesRouter);
router.use(travelAdvancedRouter);
router.use(travelAtbRouter);
router.use(travelBspRouter);
router.use(travelExtendedRouter);
router.use(travelGdsRouter);
router.use(travelNotificationsRouter);
router.use(travelPortalsRouter);
router.use(travelRouter);
router.use("/travel/visa-engine", travelVisaEngineRouter);
router.use(usersRouter);
router.use(websiteBranchesRouter);
router.use(whatsappChatRouter);
router.use("/whatsapp-service", whatsappServiceRouter);

startHybridSyncScheduler();
startLanNetworkServices();

export default router;
