import { Router } from "express";
import {
  db,
  masterDb,
  getTenantDb,
  getTenantDbPath,
  ensureMasterTenantRecord,
  checkpointDatabase,
  verifyPassword,
  hashPassword,
  createSession,
  getSessionUser,
  getSessionInfo,
  deleteSession,
  revokeUserSessions,
  isLocalDesktopMode,
  getDbDir,
} from "../lib/sqlite";
import {
  isSuperAdminUser,
  normalizeRole,
  parseManagedBranchIds,
  validateStrongPassword,
} from "../lib/branch-access";
import { decryptBranchCode } from "../lib/branch-code";
import fs from "node:fs";
import path from "node:path";
import { runWithTenant } from "../lib/tenant-context";
import {
  getTenantPolicyStatus,
  applyBootstrapSnapshotLocally,
  runBidirectionalSync,
  getLocalSyncStatusSummary,
  triggerDebouncedSync,
} from "../lib/sync-engine";
import {
  decryptJsonPayload,
  encryptHybridSecret,
  encryptJsonPayload,
  getOrCreatePersistentInstallationId,
  verifyOfflineLicensePolicy,
  OfflineLicenseSnapshot,
} from "../lib/hybrid-crypto";
import { logger } from "../lib/logger";
import { ensureLanTablesInitialized, recordLanDeviceLog } from "../lib/lan-schema";
import { broadcastLanEvent } from "../lib/lan-network";
import os from "node:os";
import crypto from "node:crypto";

const router = Router();

const loginFailureBuckets = new Map<string, number[]>();

function resolveLoginClientIp(req: any): string {
  const fwd = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  const raw = fwd || req.socket?.remoteAddress || req.ip || "";
  return raw.replace(/^::ffff:/, "") || "127.0.0.1";
}

function isLoginIpRateLimited(ip: string): boolean {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxFailures = 25;
  const recent = (loginFailureBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
  loginFailureBuckets.set(ip, recent);
  return recent.length >= maxFailures;
}

function recordLoginIpFailure(ip: string, req?: any): void {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const recent = (loginFailureBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
  recent.push(now);
  loginFailureBuckets.set(ip, recent);
  if (recent.length === 25) {
    const devId = String(req?.headers?.["x-lan-device-id"] || "").trim().toUpperCase();
    try {
      ensureLanTablesInitialized();
      recordLanDeviceLog({
        deviceId: devId || null,
        eventType: "security_alert",
        severity: "security",
        ipAddress: ip,
        message: "تم رصد محاولات دخول متكررة فاشلة من نفس عنوان IP وتفعيل الحظر المؤقت (Rate Limit)",
      });
    } catch {}
  }
}

export function getSystemDeviceId(): string {
  try {
    const interfaces = os.networkInterfaces();
    const macList: string[] = [];
    for (const name of Object.keys(interfaces).sort()) {
      const iface = interfaces[name];
      if (iface) {
        for (const ip of iface) {
          if (!ip.internal && ip.mac && ip.mac !== "00:00:00:00:00:00" && ip.mac !== "ff:ff:ff:ff:ff:ff") {
            macList.push(ip.mac.toUpperCase());
          }
        }
      }
    }
    const cpus = os.cpus() || [];
    const cpuModel = cpus[0]?.model || "GENERIC-CPU";
    const cpuCount = cpus.length;
    const totalMem = Math.round(os.totalmem() / (1024 * 1024 * 1024));
    const platform = os.platform();
    const arch = os.arch();
    const hostname = os.hostname();

    const rawId = `HWID|${platform}|${arch}|${hostname}|${cpuModel}|${cpuCount}|${totalMem}GB|${macList.sort().join(",")}`;
    const hash = crypto.createHash("sha256").update(rawId).digest("hex").toUpperCase();
    return `HW-${hash.substring(0, 4)}-${hash.substring(4, 8)}-${hash.substring(8, 12)}`;
  } catch (e) {
    return "HW-OMNI-DEV-0001";
  }
}

export const CURRENT_SYSTEM_VERSION = "1.1.0";

export interface LicenseStatusResult {
  blocked: boolean;
  code?: "license_required" | "license_expired" | "license_suspended" | "license_not_started" | "version_upgrade_required" | "device_unauthorized" | "device_blocked";
  deviceId: string;
  licenseType?: "cloud" | "desktop";
  reason?: string;
  clientName?: string;
  licenseStartDate?: string;
  expiresAt?: string;
  remainingDays?: number;
  isGracePeriod?: boolean;
  isWarning?: boolean;
  isRetentionWarning?: boolean;
  retentionDaysLeft?: number;
  warningMessage?: string;
  targetVersion?: string;
  currentVersion?: string;
  devicesLimit?: number;
  activeDevicesCount?: number;
}

export function checkLicenseStatus(deviceId?: string, tenantId = 1): LicenseStatusResult {
  try {
    const currentDevice = deviceId || getSystemDeviceId();

    // Multi-tenant policy check for tenants > 1 (or any cloud tenant row)
    if (tenantId > 1) {
      const tRow = masterDb.prepare("SELECT * FROM cloud_tenants WHERE id = ?").get(tenantId) as any;
      if (!tRow) {
        return {
          blocked: true,
          code: "license_required",
          deviceId: currentDevice,
          currentVersion: CURRENT_SYSTEM_VERSION,
          reason: "حساب المؤسسة غير موجود",
        };
      }
      const policy = getTenantPolicyStatus(tRow);
      if (!policy.allowed) {
        return {
          blocked: true,
          code: (policy.code as any) || "license_expired",
          deviceId: currentDevice,
          licenseType: "cloud",
          clientName: tRow.company_name,
          expiresAt: tRow.license_expires_at,
          remainingDays: policy.remainingDays,
          isGracePeriod: policy.isGracePeriod,
          isRetentionWarning: policy.isRetentionWarning,
          retentionDaysLeft: policy.retentionDaysLeft,
          warningMessage: policy.warningMessage,
          currentVersion: CURRENT_SYSTEM_VERSION,
          reason: policy.reason,
        };
      }
      return {
        blocked: false,
        deviceId: currentDevice,
        licenseType: "cloud",
        clientName: tRow.company_name,
        expiresAt: tRow.license_expires_at,
        remainingDays: policy.remainingDays,
        isGracePeriod: policy.isGracePeriod,
        isWarning: policy.isWarning,
        isRetentionWarning: policy.isRetentionWarning,
        retentionDaysLeft: policy.retentionDaysLeft,
        warningMessage: policy.warningMessage,
        currentVersion: CURRENT_SYSTEM_VERSION,
        devicesLimit: tRow.max_devices,
      };
    }

    // Multi-tenant policy check for Tenant #1 as well
    let t1: any = null;
    try {
      t1 = masterDb.prepare("SELECT * FROM cloud_tenants WHERE id = 1").get() as any;
      if (t1) {
        const p1 = getTenantPolicyStatus(t1);
        if (!p1.allowed) {
          return {
            blocked: true,
            code: (p1.code as any) || "license_expired",
            deviceId: currentDevice,
            licenseType: "cloud",
            clientName: t1.company_name,
            licenseStartDate: p1.licenseStartDate,
            expiresAt: t1.license_expires_at,
            remainingDays: p1.remainingDays,
            isGracePeriod: p1.isGracePeriod,
            isRetentionWarning: p1.isRetentionWarning,
            retentionDaysLeft: p1.retentionDaysLeft,
            warningMessage: p1.warningMessage,
            currentVersion: CURRENT_SYSTEM_VERSION,
            reason: p1.reason,
          };
        }
      }
    } catch {}

    const totalLicensesCount = (masterDb.prepare("SELECT COUNT(*) as c FROM licenses").get() as { c: number })?.c || 0;
    if (totalLicensesCount === 0) {
      if (t1) {
        const p1 = getTenantPolicyStatus(t1);
        return {
          blocked: false,
          deviceId: currentDevice,
          licenseType: "cloud",
          clientName: t1.company_name,
          licenseStartDate: p1.licenseStartDate,
          expiresAt: t1.license_expires_at,
          remainingDays: p1.remainingDays,
          isGracePeriod: p1.isGracePeriod,
          isWarning: p1.isWarning,
          isRetentionWarning: p1.isRetentionWarning,
          retentionDaysLeft: p1.retentionDaysLeft,
          warningMessage: p1.warningMessage,
          currentVersion: CURRENT_SYSTEM_VERSION,
          devicesLimit: t1.max_devices || 999,
        };
      }
      return {
        blocked: true,
        code: "license_required",
        deviceId: currentDevice,
        currentVersion: CURRENT_SYSTEM_VERSION,
        reason: "النظام غير مرخص. يرجى قيام مطور النظام بتسجيل الدخول وإصدار ترخيص السحابة أو ترخيص الجهاز."
      };
    }

    const lic = masterDb.prepare("SELECT * FROM licenses WHERE active=1 AND (status IS NULL OR status='active') ORDER BY id DESC LIMIT 1").get() as any;
    if (!lic) {
      return {
        blocked: true,
        code: "license_suspended",
        deviceId: currentDevice,
        currentVersion: CURRENT_SYSTEM_VERSION,
        reason: "تم إيقاف أو تعليق ترخيص النظام من قبل المطور. يرجى التواصل مع مطور النظام لتفعيل الترخيص."
      };
    }

    const expireDate = new Date(lic.expires_at);
    const currentDate = new Date();
    
    // Set both to midnight to count full days
    expireDate.setHours(0, 0, 0, 0);
    currentDate.setHours(0, 0, 0, 0);

    const diffTime = expireDate.getTime() - currentDate.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      return { 
        blocked: true, 
        code: "license_expired",
        deviceId: currentDevice,
        clientName: lic.client_name,
        expiresAt: lic.expires_at,
        licenseType: lic.license_type || "cloud",
        currentVersion: CURRENT_SYSTEM_VERSION,
        reason: `انتهت فترة صلاحية ترخيص النظام الممنوحة لهذا العميل (${lic.expires_at}). يرجى التواصل مع المطور لتجديد وتمديد الترخيص السحابي.`
      };
    }

    // Version validation check
    if (lic.target_version && lic.target_version !== "*" && lic.target_version !== CURRENT_SYSTEM_VERSION) {
      return {
        blocked: true,
        code: "version_upgrade_required",
        deviceId: currentDevice,
        clientName: lic.client_name,
        expiresAt: lic.expires_at,
        licenseType: lic.license_type || "cloud",
        targetVersion: lic.target_version,
        currentVersion: CURRENT_SYSTEM_VERSION,
        reason: `تم تثبيت وتحديث إصدار جديد من النظام (v${CURRENT_SYSTEM_VERSION}) بينما الترخيص السابق مخصص للنسخة (v${lic.target_version}). لا يُسمح بتشغيل النظام بعد التحديث إلا بعد اعتماد وترخيص الإصدار الجديد من قِبل المطور.`
      };
    }

    const activeDevicesCount = (masterDb.prepare("SELECT COUNT(*) as c FROM license_devices WHERE license_id=? AND (status IS NULL OR status='authorized' OR status='active')").get(lic.id) as { c: number })?.c || 1;

    const isWarning = diffDays <= 15 && diffDays > 0;
    const warningMessage = isWarning
      ? `تنبيه: متبقي ${diffDays} يوم فقط على انتهاء ترخيص هذا الجهاز (${lic.expires_at}). يرجى سرعة التواصل مع إدارة ومطور النظام لتجديد الترخيص قبل موعد التوقف.`
      : undefined;

    const isCloudLicense = !lic.license_type || lic.license_type === "cloud" || lic.license_type === "سحابي";
    if (isCloudLicense) {
      return {
        blocked: false,
        deviceId: currentDevice,
        licenseType: "cloud",
        clientName: lic.client_name,
        expiresAt: lic.expires_at,
        remainingDays: diffDays,
        isWarning,
        warningMessage,
        targetVersion: lic.target_version || CURRENT_SYSTEM_VERSION,
        currentVersion: CURRENT_SYSTEM_VERSION,
        devicesLimit: lic.devices_limit || 999,
        activeDevicesCount
      };
    }

    const deviceCheck = masterDb.prepare("SELECT * FROM license_devices WHERE license_id=? AND device_id=?").get(lic.id, currentDevice) as any;
    
    if (!deviceCheck) {
      return { 
        blocked: true, 
        code: "device_unauthorized",
        deviceId: currentDevice,
        licenseType: "desktop",
        clientName: lic.client_name,
        expiresAt: lic.expires_at,
        remainingDays: diffDays,
        currentVersion: CURRENT_SYSTEM_VERSION,
        reason: `هذا الجهاز (بصمة الجهاز: ${currentDevice}) غير مرخص له بتشغيل النظام. يُمنع منعاً باتاً تشغيل النظام عند نسخ ملفاته إلى جهاز آخر بدون ترخيص معتمد من المطور.`
      };
    }

    if (deviceCheck.status === 'blocked' || deviceCheck.status === 'disabled') {
      return {
        blocked: true,
        code: "device_blocked",
        deviceId: currentDevice,
        licenseType: "desktop",
        clientName: lic.client_name,
        expiresAt: lic.expires_at,
        remainingDays: diffDays,
        currentVersion: CURRENT_SYSTEM_VERSION,
        reason: `تم حظر هذا الجهاز (${currentDevice}) من قِبل المطور. يرجى التواصل مع المطور لفك الحظر.`
      };
    }

    try {
      masterDb.prepare("UPDATE license_devices SET last_active = datetime('now', 'localtime') WHERE id = ?").run(deviceCheck.id);
    } catch (e) {}

    return { 
      blocked: false,
      deviceId: currentDevice,
      licenseType: "desktop",
      clientName: lic.client_name,
      expiresAt: lic.expires_at,
      remainingDays: diffDays,
      isWarning,
      warningMessage,
      targetVersion: lic.target_version || CURRENT_SYSTEM_VERSION,
      currentVersion: CURRENT_SYSTEM_VERSION,
      devicesLimit: lic.devices_limit,
      activeDevicesCount
    };
  } catch (e) {
    return {
      blocked: true,
      code: "license_required",
      deviceId: getSystemDeviceId(),
      currentVersion: CURRENT_SYSTEM_VERSION,
      reason: "خطأ في فحص ترخيص النظام. يرجى التواصل مع مطور النظام."
    };
  }
}

function parseAllowedModules(raw: any): string[] | null {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw.filter((x) => typeof x === "string");
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === "string");
    } catch {}
  }
  return null;
}

export const ALL_GRANULAR_PERM_KEYS = [
  "perm_approve",
  "perm_export",
  "perm_audit",
  "perm_create_invoice",
  "perm_edit_invoice",
  "perm_cancel_invoice",
  "perm_return",
  "perm_view_prices",
  "perm_view_profits",
  "perm_edit_stock",
  "perm_stocktake",
  "perm_edit_entries",
  "perm_close_periods",
  "perm_view_salaries",
  "perm_accounting_payment",
  "perm_accounting_receipt",
  "perm_accounting_journal",
  "perm_accounting_safes",
  "perm_safes_manage",
  "perm_safes_operate",
  "perm_accounting_reports",
  "perm_website_identity",
  "perm_website_pages",
  "perm_website_promos",
  "perm_travel_customers",
  "perm_travel_branches",
  "perm_travel_tasks",
  "perm_services_flights",
  "perm_services_hotels",
  "perm_services_visas_buses",
  "perm_services_packages",
  "perm_sales_invoices",
  "perm_sales_quotes",
  "perm_sales_commissions",
  "perm_sales_reports",
  "perm_purchases_requests",
  "perm_purchases_invoices",
  "perm_purchases_payments",
  "perm_hr_employees",
  "perm_hr_attendance",
  "perm_hr_salaries",
  "perm_hr_loans",
  "perm_admin_users",
  "perm_admin_backup",
  "perm_admin_settings",
] as const;

export function extractGranularPermissions(row: any, isSuper: boolean): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  const roleLower = String(row?.role || "").trim().toLowerCase();
  const isCashier = roleLower === "cashier" || roleLower === "branch_cashier" || roleLower === "كاشير" || roleLower === "كاشير فرع" || roleLower === "أمين صندوق";
  const isBranchMgr = roleLower === "branch_manager" || roleLower === "مدير فرع";
  for (const key of ALL_GRANULAR_PERM_KEYS) {
    if (isSuper) {
      out[key] = true;
    } else if (key === "perm_approve" || key === "perm_audit") {
      out[key] = Boolean(row?.[key]);
    } else if (key === "perm_safes_manage" || key === "perm_safes_operate") {
      if (row?.[key] !== undefined && row?.[key] !== null) {
        out[key] = Boolean(row[key]);
      } else if (isBranchMgr) {
        out[key] = true;
      } else if (isCashier) {
        out[key] = false;
      } else {
        out[key] = row?.perm_accounting_safes !== undefined && row?.perm_accounting_safes !== null ? Boolean(row.perm_accounting_safes) : false;
      }
    } else {
      out[key] = row?.[key] !== undefined && row?.[key] !== null ? Boolean(row[key]) : true;
    }
  }
  return out;
}

const GRANULAR_PERM_SELECT_SQL = `
  COALESCE(perm_approve, 0) as perm_approve,
  COALESCE(perm_export, 1) as perm_export,
  COALESCE(perm_audit, 0) as perm_audit,
  COALESCE(perm_create_invoice, 1) as perm_create_invoice,
  COALESCE(perm_edit_invoice, 1) as perm_edit_invoice,
  COALESCE(perm_cancel_invoice, 1) as perm_cancel_invoice,
  COALESCE(perm_return, 1) as perm_return,
  COALESCE(perm_view_prices, 1) as perm_view_prices,
  COALESCE(perm_view_profits, 1) as perm_view_profits,
  COALESCE(perm_edit_stock, 1) as perm_edit_stock,
  COALESCE(perm_stocktake, 1) as perm_stocktake,
  COALESCE(perm_edit_entries, 1) as perm_edit_entries,
  COALESCE(perm_close_periods, 1) as perm_close_periods,
  COALESCE(perm_view_salaries, 1) as perm_view_salaries,
  COALESCE(perm_accounting_payment, 1) as perm_accounting_payment,
  COALESCE(perm_accounting_receipt, 1) as perm_accounting_receipt,
  COALESCE(perm_accounting_journal, 1) as perm_accounting_journal,
  COALESCE(perm_accounting_safes, 1) as perm_accounting_safes,
  perm_safes_manage,
  perm_safes_operate,
  assigned_safe_id,
  COALESCE(perm_accounting_reports, 1) as perm_accounting_reports,
  COALESCE(perm_website_identity, 1) as perm_website_identity,
  COALESCE(perm_website_pages, 1) as perm_website_pages,
  COALESCE(perm_website_promos, 1) as perm_website_promos,
  COALESCE(perm_travel_customers, 1) as perm_travel_customers,
  COALESCE(perm_travel_branches, 1) as perm_travel_branches,
  COALESCE(perm_travel_tasks, 1) as perm_travel_tasks,
  COALESCE(perm_services_flights, 1) as perm_services_flights,
  COALESCE(perm_services_hotels, 1) as perm_services_hotels,
  COALESCE(perm_services_visas_buses, 1) as perm_services_visas_buses,
  COALESCE(perm_services_packages, 1) as perm_services_packages,
  COALESCE(perm_sales_invoices, 1) as perm_sales_invoices,
  COALESCE(perm_sales_quotes, 1) as perm_sales_quotes,
  COALESCE(perm_sales_commissions, 1) as perm_sales_commissions,
  COALESCE(perm_sales_reports, 1) as perm_sales_reports,
  COALESCE(perm_purchases_requests, 1) as perm_purchases_requests,
  COALESCE(perm_purchases_invoices, 1) as perm_purchases_invoices,
  COALESCE(perm_purchases_payments, 1) as perm_purchases_payments,
  COALESCE(perm_hr_employees, 1) as perm_hr_employees,
  COALESCE(perm_hr_attendance, 1) as perm_hr_attendance,
  COALESCE(perm_hr_salaries, 1) as perm_hr_salaries,
  COALESCE(perm_hr_loans, 1) as perm_hr_loans,
  COALESCE(perm_admin_users, 1) as perm_admin_users,
  COALESCE(perm_admin_backup, 1) as perm_admin_backup,
  COALESCE(perm_admin_settings, 1) as perm_admin_settings
`;

export function getAuthUser(req: any) {
  try {
    const auth = req.headers?.authorization;
    if (auth?.startsWith("Bearer ")) {
      const token = auth.slice(7).trim();
      if (token) {
        const sInfo = getSessionInfo(token);
        if (sInfo?.userId) {
          let user: any = null;
          try {
            user = masterDb
              .prepare(`
                SELECT id, username, name, role, active, can_discount, allowed_modules,
                       COALESCE(tenant_id, 1) as tenant_id,
                       COALESCE(branch_id, default_branch_id, 1) as branch_id,
                       COALESCE(default_branch_id, branch_id, 1) as default_branch_id,
                       COALESCE(must_change_password, 0) as must_change_password,
                       COALESCE(can_access_all_branches, 0) as can_access_all_branches,
                       managed_branch_ids,
                       ${GRANULAR_PERM_SELECT_SQL}
                FROM users WHERE id=?
              `)
              .get(sInfo.userId) as any;
          } catch {
            user = masterDb
              .prepare("SELECT id, username, name, role, active, can_discount, COALESCE(tenant_id, 1) as tenant_id FROM users WHERE id=?")
              .get(sInfo.userId) as any;
          }
          if (user && user.active) {
            const effectiveTenantId = Number(sInfo.tenantId || user.tenant_id || 1);
            let effectiveUser: any = user;
            let branchDb: any = masterDb;

            if (effectiveTenantId > 1 && !isLocalDesktopMode()) {
              try {
                const tDb = getTenantDb(effectiveTenantId);
                branchDb = tDb;
                let tUser: any = null;
                try {
                  tUser = tDb
                    .prepare(`
                      SELECT id, username, name, role, active, can_discount, allowed_modules,
                             COALESCE(branch_id, default_branch_id, 1) as branch_id,
                             COALESCE(default_branch_id, branch_id, 1) as default_branch_id,
                             COALESCE(must_change_password, 0) as must_change_password,
                             COALESCE(can_access_all_branches, 0) as can_access_all_branches,
                             managed_branch_ids,
                             ${GRANULAR_PERM_SELECT_SQL}
                      FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))
                    `)
                    .get(user.username) as any;
                } catch {
                  tUser = tDb
                    .prepare("SELECT id, username, name, role, active, can_discount FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))")
                    .get(user.username) as any;
                }
                if (tUser) {
                  if (!tUser.active) return null;
                  effectiveUser = {
                    ...tUser,
                    allowed_modules: parseAllowedModules(tUser.allowed_modules ?? user.allowed_modules),
                    tenant_id: effectiveTenantId,
                    master_user_id: user.id,
                  };
                }
              } catch {}
            } else {
              effectiveUser = {
                ...user,
                allowed_modules: parseAllowedModules(user.allowed_modules),
                tenant_id: effectiveTenantId,
              };
            }

            const assignedBranchId = Number(effectiveUser.branch_id || effectiveUser.default_branch_id || 1);
            let branchRow: any = null;
            try {
              branchRow = branchDb.prepare("SELECT id, name, code, active, branch_type FROM branches WHERE id = ?").get(assignedBranchId);
            } catch {}

            const isSuper = isSuperAdminUser(effectiveUser);

            // Enforce active branch check for branch-restricted users
            if (branchRow && Number(branchRow.active) === 0 && !isSuper) {
              return null;
            }

            return {
              ...effectiveUser,
              branch_id: assignedBranchId,
              default_branch_id: Number(effectiveUser.default_branch_id || assignedBranchId),
              must_change_password: Boolean(effectiveUser.must_change_password),
              can_access_all_branches: Boolean(effectiveUser.can_access_all_branches) || isSuper,
              managed_branch_ids: parseManagedBranchIds(effectiveUser.managed_branch_ids),
              assigned_safe_id: effectiveUser.assigned_safe_id ? Number(effectiveUser.assigned_safe_id) : null,
              ...extractGranularPermissions(effectiveUser, isSuper),
              branch_name: branchRow?.name || "الفرع الرئيسي",
              branch_code: branchRow?.code || "MAIN-01",
              branch_active: branchRow ? Boolean(branchRow.active) : true,
            };
          }
        }
      }
    }

    return null;
  } catch (e) {
    return null;
  }
}

router.post("/auth/login", async (req, res) => {
  const loginIp = resolveLoginClientIp(req);
  if (isLoginIpRateLimited(loginIp)) {
    res.status(429).json({
      error: "too_many_attempts",
      code: "too_many_attempts",
      message: "تم تعليق محاولات تسجيل الدخول مؤقتاً من هذا العنوان بسبب تكرار المحاولات الفاشلة. يرجى المحاولة بعد 15 دقيقة.",
    });
    return;
  }
  const { username, password, cloud_url, device_id, installation_id, force_offline, branch_connect_code, tenant_id } = req.body || {};
  if (!username || !password) {
    res.status(400).json({ error: "يرجى إدخال اسم المستخدم وكلمة المرور" });
    return;
  }

  const decryptedBranch = branch_connect_code ? decryptBranchCode(String(branch_connect_code)) : null;
  const hintedTenantId = Number(
    (decryptedBranch?.type === "branch_connect" ? decryptedBranch.tenant_id : 0) || tenant_id || 0
  );
  const cleanUsername = String(username).trim();
  const isDeveloperUser = cleanUsername.toLowerCase() === "developer";
  const localMode = isLocalDesktopMode();
  const requestedCloudUrl = String(cloud_url || "").trim();
  const preCfg = (masterDb.prepare("SELECT mode, cloud_server_url, is_bootstrapped, encrypted_sync_token, cloud_account_id, encrypted_license_snapshot FROM sync_runtime_config WHERE id = 1").get() as any) || {};
  const isTrulyBoundLocal = Boolean(
    preCfg.is_bootstrapped &&
      (preCfg.encrypted_sync_token || preCfg.cloud_account_id || preCfg.encrypted_license_snapshot)
  );
  const hasSavedLocalCloudUrl =
    preCfg.mode !== "cloud" && Boolean(String(preCfg.cloud_server_url || process.env.OMNIFLY_CLOUD_URL || "").trim());
  const shouldAttemptCloudAuth =
    !isDeveloperUser && (Boolean(requestedCloudUrl) || hasSavedLocalCloudUrl || (localMode && isTrulyBoundLocal));

  // ── HYBRID LOCAL DESKTOP MODE LOGIN ──
  if (shouldAttemptCloudAuth) {
    const cfg = (masterDb.prepare("SELECT * FROM sync_runtime_config WHERE id = 1").get() as any) || {};
    const isTrulyBound = Boolean(
      cfg.is_bootstrapped &&
        (cfg.encrypted_sync_token || cfg.cloud_account_id || cfg.encrypted_license_snapshot)
    );
    const rawCloudUrl = String(
      cloud_url || cfg.cloud_server_url || process.env.OMNIFLY_CLOUD_URL || ""
    )
      .trim()
      .replace(/\/+$/, "");

    let effectiveCloudUrl = "";
    if (rawCloudUrl) {
      try {
        const parsedUrl = new URL(rawCloudUrl);
        const h = parsedUrl.hostname.toLowerCase();
        if (
          (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") &&
          h &&
          h !== "169.254.169.254" &&
          h !== "metadata.google.internal" &&
          !h.endsWith(".internal")
        ) {
          effectiveCloudUrl = parsedUrl.toString().replace(/\/+$/, "");
        }
      } catch {}
      if (!effectiveCloudUrl) {
        res.status(400).json({
          error: "cloud_url_required",
          code: "cloud_url_required",
          message: "عنوان الخادم السحابي المدخل غير صالح. يرجى إدخال رابط يبدأ بـ http:// أو https://.",
        });
        return;
      }
    }

    if (!effectiveCloudUrl && !isTrulyBound) {
      res.status(400).json({
        error: "cloud_url_required",
        code: "cloud_url_required",
        message: "يرجى إدخال عنوان الخادم السحابي (Cloud Server URL) في خانة إعدادات الربط السحابي للتحقق من حسابك ومزامنة بياناتك.",
      });
      return;
    }

    const effectiveInstallId =
      installation_id || cfg.installation_id || getOrCreatePersistentInstallationId(getDbDir());
    const effectiveDeviceId = device_id || cfg.device_id || getSystemDeviceId();

    // 1. Try Online Cloud Verification first (if cloud URL configured & not forced offline)
    if (effectiveCloudUrl && !force_offline) {
      let cloudRes: Response | null = null;
      let cloudJson: any = null;
      try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 8000);
        try {
          cloudRes = await fetch(`${effectiveCloudUrl}/api/cloud/auth/desktop-login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              username: cleanUsername,
              password,
              installation_id: effectiveInstallId,
              device_id: effectiveDeviceId,
              device_name: req.body.device_name || os.hostname(),
              os_info: `${os.platform()} ${os.arch()}`,
              app_version: CURRENT_SYSTEM_VERSION,
            }),
            signal: ctrl.signal,
          });
        } finally {
          clearTimeout(tm);
        }
        cloudJson = await cloudRes.json().catch(() => ({}));
      } catch (netErr: any) {
        logger.warn({ err: netErr?.message }, "Cloud unreachable during local login, using offline verification");
        cloudRes = null;
      }

      if (cloudRes) {
        if (!cloudRes.ok) {
          // Persist expired/suspended revocation locally too so offline cache stays authoritative
          if (cloudJson?.code === "license_expired" || cloudJson?.code === "license_suspended") {
            const oldSnap = decryptJsonPayload<OfflineLicenseSnapshot>(cfg.encrypted_license_snapshot);
            if (oldSnap) {
              oldSnap.licenseStatus = cloudJson.code === "license_expired" ? "expired" : "suspended";
              oldSnap.subscriptionStatus = oldSnap.licenseStatus;
              oldSnap.lastServerContactMs = Date.now();
              masterDb
                .prepare("UPDATE sync_runtime_config SET encrypted_license_snapshot = ?, sync_status = 'License Expired' WHERE id = 1")
                .run(encryptJsonPayload(oldSnap));
            }
          }
          res.status(cloudRes.status).json({
            error: cloudJson.code || cloudJson.error || "auth_failed",
            code: cloudJson.code || "auth_failed",
            message: cloudJson.error || cloudJson.message || "تعذر تسجيل الدخول من الخادم السحابي",
            tenantName: cloudJson.tenantName,
            tenantCode: cloudJson.tenantCode,
            username: cloudJson.username || cleanUsername,
            deviceId: effectiveDeviceId,
            installationId: effectiveInstallId,
          });
          return;
        }

        const cloudTenant = cloudJson.tenant;
        const cloudTenantId = Number(cloudTenant?.id || 1);

        // Tenant Isolation Guard: Prevent mixing Tenant A and Tenant B in one truly-bound Local DB
        if (isTrulyBound && Number(cfg.tenant_id) > 0 && Number(cfg.tenant_id) !== cloudTenantId) {
          res.status(409).json({
            error: "tenant_mismatch",
            code: "tenant_mismatch",
            message: `هذا التثبيت المحلي مرتبط بمؤسسة أخرى (${cfg.company_name || cfg.tenant_code}). يُمنع خلط بيانات مؤسستين في نفس قاعدة البيانات المحلية.`,
          });
          return;
        }

        let bootstrappedNow = false;
        if (!isTrulyBound || Number(cfg.tenant_id) !== cloudTenantId) {
          let bootRes: Response;
          let bootJson: any = {};
          try {
            const bootCtrl = new AbortController();
            const bootTm = setTimeout(() => bootCtrl.abort(), 20000);
            try {
              bootRes = await fetch(`${effectiveCloudUrl}/api/cloud/sync/bootstrap`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "x-sync-token": cloudJson.deviceSyncToken,
                },
                signal: bootCtrl.signal,
              });
            } finally {
              clearTimeout(bootTm);
            }
            bootJson = await bootRes.json().catch(() => ({}));
          } catch (bootNetErr: any) {
            logger.warn({ err: bootNetErr?.message }, "Cloud unreachable while downloading bootstrap snapshot");
            res.status(503).json({
              error: "cloud_connection_required",
              code: "cloud_connection_required",
              message: "تعذر تنزيل بيانات المؤسسة الأولية من الخادم السحابي.",
            });
            return;
          }

          if (!bootRes.ok) {
            res.status(bootRes.status).json({
              error: bootJson.code || "bootstrap_failed",
              message: bootJson.error || "فشل تنزيل بيانات المؤسسة الأولية من السحابة",
            });
            return;
          }

          try {
            applyBootstrapSnapshotLocally({
              snapshot: bootJson,
              cloudUrl: effectiveCloudUrl,
              deviceSyncToken: cloudJson.deviceSyncToken,
              licenseSnapshot: cloudJson.licenseSnapshot,
              tenant: cloudTenant,
              user: cloudJson.user,
            });
            bootstrappedNow = true;
            // Immediately push any preserved offline local transactions created before first cloud link
            await runBidirectionalSync("manual").catch(() => {});
          } catch (applyErr: any) {
            logger.error({ err: applyErr?.message, stack: applyErr?.stack }, "Failed applying bootstrap snapshot locally");
            res.status(500).json({
              error: "bootstrap_apply_failed",
              code: "bootstrap_apply_failed",
              message: applyErr?.message || "فشل تطبيق بيانات المؤسسة في قاعدة البيانات المحلية",
            });
            return;
          }
        } else {
          // Already bootstrapped for the same tenant: update tokens & trigger delta sync
          masterDb
            .prepare(
              `UPDATE sync_runtime_config
               SET cloud_server_url = ?, device_id = ?, encrypted_sync_token = ?, encrypted_license_snapshot = ?,
                   company_name = ?, updated_at = datetime('now', 'localtime')
               WHERE id = 1`
            )
            .run(
              effectiveCloudUrl,
              effectiveDeviceId,
              encryptHybridSecret(cloudJson.deviceSyncToken),
              encryptJsonPayload(cloudJson.licenseSnapshot),
              cloudTenant.company_name || cfg.company_name
            );
          await runBidirectionalSync("manual").catch(() => {});
        }

        // Resolve local synced user record and create local session
        let localUser = masterDb
          .prepare("SELECT * FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))")
          .get(cleanUsername) as any;

        if (!localUser) {
          const tmpHash = hashPassword(String(password));
          const ins = masterDb
            .prepare("INSERT INTO users (username, password_hash, name, role, active, can_discount, tenant_id) VALUES (?, ?, ?, ?, 1, 1, ?)")
            .run(cloudJson.user.username, tmpHash, cloudJson.user.name, cloudJson.user.role, cloudTenantId);
          localUser = masterDb.prepare("SELECT * FROM users WHERE id=?").get(ins.lastInsertRowid);
        } else if (!verifyPassword(String(password), localUser.password_hash)) {
          // Refresh local password hash silently when Cloud verified newer password
          const freshHash = hashPassword(String(password));
          masterDb.prepare("UPDATE sync_internal_guard SET suppress = 1 WHERE id = 1").run();
          try {
            masterDb.prepare("UPDATE users SET password_hash = ?, active = 1 WHERE id = ?").run(freshHash, localUser.id);
          } finally {
            masterDb.prepare("UPDATE sync_internal_guard SET suppress = 0 WHERE id = 1").run();
          }
        }

        const token = createSession(localUser.id, cloudTenantId, localUser.username);
        const localSuper = isSuperAdminUser(localUser);
        res.json({
          token,
          user: {
            id: localUser.id,
            username: localUser.username,
            name: localUser.name,
            role: localUser.role,
            active: Boolean(localUser.active),
            can_discount: Boolean(localUser.can_discount ?? true),
            allowed_modules: parseAllowedModules(localUser.allowed_modules),
            tenant_id: cloudTenantId,
            branch_id: Number(localUser.branch_id || localUser.default_branch_id || 1),
            default_branch_id: Number(localUser.default_branch_id || localUser.branch_id || 1),
            must_change_password: Boolean(localUser.must_change_password),
            can_access_all_branches: Boolean(localUser.can_access_all_branches) || localSuper,
            managed_branch_ids: parseManagedBranchIds(localUser.managed_branch_ids),
            assigned_safe_id: localUser.assigned_safe_id ? Number(localUser.assigned_safe_id) : null,
            ...extractGranularPermissions(localUser, localSuper),
          },
          tenant: cloudTenant,
          bootstrapped: bootstrappedNow,
          offline: false,
          syncStatus: getLocalSyncStatusSummary(),
        });
        return;
      }
    }

    // 2. Offline Verification Path
    if (!isTrulyBound) {
      res.status(503).json({
        error: "cloud_connection_required",
        code: "cloud_connection_required",
        message: "يتطلب أول تسجيل دخول للنسخة المحلية الاتصال بالخادم السحابي للتحقق من الاشتراك وتنزيل بيانات المؤسسة.",
      });
      return;
    }

    const offlineSnap = decryptJsonPayload<OfflineLicenseSnapshot>(cfg.encrypted_license_snapshot);
    const offlineCheck = verifyOfflineLicensePolicy(offlineSnap);
    if (offlineCheck.updatedSnapshot) {
      try {
        masterDb
          .prepare("UPDATE sync_runtime_config SET encrypted_license_snapshot = ? WHERE id = 1")
          .run(encryptJsonPayload(offlineCheck.updatedSnapshot));
      } catch {}
    }

    if (!offlineCheck.allowed) {
      res.status(403).json({
        error: offlineCheck.code || "license_expired",
        code: offlineCheck.code || "license_expired",
        message: offlineCheck.reason || "انتهى الترخيص أو تجاوز مهلة العمل دون اتصال.",
      });
      return;
    }

    const localUser = masterDb
      .prepare("SELECT * FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))")
      .get(cleanUsername) as any;

    if (!localUser || !localUser.active || !verifyPassword(password, localUser.password_hash)) {
      res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
      return;
    }

    const token = createSession(localUser.id, Number(cfg.tenant_id || 1), localUser.username);
    const localOfflineSuper = isSuperAdminUser(localUser);
    masterDb.prepare("UPDATE sync_runtime_config SET sync_status = 'Offline' WHERE id = 1").run();

    res.json({
      token,
      user: {
        id: localUser.id,
        username: localUser.username,
        name: localUser.name,
        role: localUser.role,
        active: Boolean(localUser.active),
        can_discount: Boolean(localUser.can_discount ?? true),
        allowed_modules: parseAllowedModules(localUser.allowed_modules),
        tenant_id: Number(cfg.tenant_id || 1),
        branch_id: Number(localUser.branch_id || localUser.default_branch_id || 1),
        default_branch_id: Number(localUser.default_branch_id || localUser.branch_id || 1),
        must_change_password: Boolean(localUser.must_change_password),
        can_access_all_branches: Boolean(localUser.can_access_all_branches) || localOfflineSuper,
        managed_branch_ids: parseManagedBranchIds(localUser.managed_branch_ids),
        assigned_safe_id: localUser.assigned_safe_id ? Number(localUser.assigned_safe_id) : null,
        ...extractGranularPermissions(localUser, localOfflineSuper),
      },
      offline: true,
      bootstrapped: false,
      syncStatus: getLocalSyncStatusSummary(),
    });
    return;
  }

  // ── CLOUD / WEB MODE OR DEVELOPER LOGIN ──
  let user = masterDb.prepare("SELECT * FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))").get(cleanUsername) as any;

  // Self-healing directory fallback: recover user if present in any tenant_N.db on disk but missing from masterDb
  if (!user && !isDeveloperUser && !localMode) {
    try {
      const candidateTenantIds = new Set<number>();
      if (Number.isInteger(hintedTenantId) && hintedTenantId > 1) {
        candidateTenantIds.add(hintedTenantId);
      }
      const allTenants = masterDb.prepare("SELECT id FROM cloud_tenants WHERE id > 1 ORDER BY id ASC").all() as Array<{ id: number }>;
      for (const ct of allTenants) {
        if (Number(ct.id) > 1) candidateTenantIds.add(Number(ct.id));
      }
      const tenantsDir = path.dirname(getTenantDbPath(2));
      if (fs.existsSync(tenantsDir)) {
        for (const f of fs.readdirSync(tenantsDir)) {
          const m = f.match(/^tenant_(\d+)\.db$/i);
          if (m && Number(m[1]) > 1) candidateTenantIds.add(Number(m[1]));
        }
      }

      for (const tid of candidateTenantIds) {
        if (!fs.existsSync(getTenantDbPath(tid))) continue;
        const tDb = getTenantDb(tid, true);
        const tUser = tDb
          .prepare("SELECT * FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))")
          .get(cleanUsername) as any;
        if (tUser) {
          ensureMasterTenantRecord(tid, tDb);
          if (!tUser.active) {
            res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة أو الحساب معطل" });
            return;
          }
          if (!verifyPassword(password, tUser.password_hash)) {
            res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
            return;
          }
          masterDb
            .prepare(
              `INSERT OR IGNORE INTO users (
                username, password_hash, name, role, active, can_discount, tenant_id,
                email, phone, status, full_name, allowed_modules, branch_id, default_branch_id,
                must_change_password, can_access_all_branches, perm_approve, perm_export, perm_audit
              ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              tUser.username,
              tUser.password_hash,
              tUser.name || tUser.username,
              tUser.role || "admin",
              tUser.can_discount ? 1 : 0,
              tid,
              tUser.email ?? null,
              tUser.phone ?? null,
              tUser.status ?? "نشط",
              tUser.full_name ?? tUser.name ?? tUser.username,
              tUser.allowed_modules ?? null,
              Number(tUser.default_branch_id || tUser.branch_id || 1),
              tUser.must_change_password ? 1 : 0,
              tUser.can_access_all_branches ? 1 : 0,
              tUser.perm_approve ? 1 : 0,
              tUser.perm_export !== undefined ? (tUser.perm_export ? 1 : 0) : 1,
              tUser.perm_audit ? 1 : 0
            );
          checkpointDatabase(masterDb);
          user = masterDb
            .prepare("SELECT * FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))")
            .get(cleanUsername) as any;
          break;
        }
      }
    } catch {}
  }

  if (!user || !user.active) {
    recordLoginIpFailure(loginIp, req);
    res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة أو الحساب معطل" });
    return;
  }

  // Brute-force lockout check
  if (user.locked_until) {
    const lockedUntilMs = new Date(String(user.locked_until).replace(" ", "T")).getTime();
    if (!Number.isNaN(lockedUntilMs) && lockedUntilMs > Date.now()) {
      res.status(429).json({
        error: "account_locked",
        message: "تم تعليق تسجيل الدخول مؤقتاً بسبب تكرار المحاولات الفاشلة. يرجى المحاولة بعد 15 دقيقة.",
      });
      return;
    }
  }

  const userTenantId = Number(user.tenant_id) || 1;
  if (userTenantId > 1 && !localMode) {
    try {
      ensureMasterTenantRecord(userTenantId);
    } catch {}
  }
  let ok = verifyPassword(password, user.password_hash);
  if (!ok && userTenantId > 1 && !localMode) {
    try {
      if (fs.existsSync(getTenantDbPath(userTenantId))) {
        const tDb = getTenantDb(userTenantId, true);
        const tUser = tDb
          .prepare("SELECT * FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))")
          .get(cleanUsername) as any;
        if (tUser && tUser.active && verifyPassword(password, tUser.password_hash)) {
          ok = true;
          masterDb.prepare("UPDATE users SET password_hash=?, active=1 WHERE id=?").run(tUser.password_hash, user.id);
          checkpointDatabase(masterDb);
        }
      }
    } catch {}
  }

  if (!ok) {
    recordLoginIpFailure(loginIp, req);
    try {
      const attempts = Number(user.failed_login_attempts || 0) + 1;
      if (attempts >= 5) {
        masterDb
          .prepare("UPDATE users SET failed_login_attempts = ?, locked_until = datetime('now', 'localtime', '+15 minutes') WHERE id = ?")
          .run(attempts, user.id);
      } else {
        masterDb.prepare("UPDATE users SET failed_login_attempts = ? WHERE id = ?").run(attempts, user.id);
      }
      runWithTenant(userTenantId, () => {
        try {
          db.prepare(
            "INSERT INTO audit_logs (user_id, user_name, action, action_type, entity_type, details, branch_id, module, outcome, failure_reason, created_at) VALUES (?, ?, ?, 'login', 'auth', ?, ?, 'auth', 'failed', 'كلمة مرور غير صحيحة', datetime('now', 'localtime'))"
          ).run(user.id, user.name, `محاولة دخول فاشلة: ${cleanUsername}`, `المحاولة رقم ${attempts}`, Number(user.branch_id || 1));
        } catch {}
      });
    } catch {}
    res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    return;
  }

  // Clear brute-force lock counters on valid password
  try {
    if (Number(user.failed_login_attempts || 0) > 0 || user.locked_until) {
      masterDb.prepare("UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?").run(user.id);
    }
  } catch {}

  let loginLicenseInfo: LicenseStatusResult | null = null;
  if (!isDeveloperUser) {
    const rawDeviceId = req.body?.device_id || req.headers?.["x-device-id"] || getSystemDeviceId();
    const cleanDeviceId = String(rawDeviceId || "").trim().toUpperCase();

    // 1. Strict Master System License Expiry Check (All accounts and branches depend on Master License)
    const masterStatus = checkLicenseStatus(cleanDeviceId, 1);
    if (masterStatus.blocked) {
      res.status(403).json({
        error: masterStatus.code || "license_blocked",
        code: masterStatus.code || "license_blocked",
        deviceId: cleanDeviceId,
        expiresAt: masterStatus.expiresAt,
        message: masterStatus.reason || "انتهت فترة صلاحية ترخيص النظام الممنوحة للمؤسسة/الحساب الرئيسي. يمنع الدخول للنظام من كافة الحسابات والفروع حتى تجديد الترخيص من قِبل المطور."
      });
      return;
    }

    // 2. Specific Tenant License check (if tenantId > 1)
    if (userTenantId > 1) {
      const tenantStatus = checkLicenseStatus(cleanDeviceId, userTenantId);
      if (tenantStatus.blocked) {
        res.status(403).json({
          error: tenantStatus.code || "license_blocked",
          code: tenantStatus.code || "license_blocked",
          deviceId: cleanDeviceId,
          expiresAt: tenantStatus.expiresAt,
          message: tenantStatus.reason || "تم إيقاف أو انتهاء ترخيص هذا الحساب. يرجى التواصل مع إدارة النظام أو المطور."
        });
        return;
      }
      loginLicenseInfo = tenantStatus;
    } else {
      loginLicenseInfo = masterStatus;
    }

    // 3. Multi-Device Authorization & Limit Check (Max Devices per Account)
    const effectiveTenantId = userTenantId || 1;
    const tenantRow = masterDb.prepare("SELECT * FROM cloud_tenants WHERE id = ?").get(effectiveTenantId) as any;
    const activeLic = masterDb.prepare("SELECT * FROM licenses WHERE active = 1 ORDER BY id DESC LIMIT 1").get() as any;
    const maxDevicesAllowed = tenantRow ? Math.max(1, Number(tenantRow.max_devices) || 1) : Math.max(1, Number(activeLic?.devices_limit) || 1);

    const existingInst = masterDb.prepare("SELECT * FROM tenant_installations WHERE tenant_id = ? AND UPPER(device_id) = ?").get(effectiveTenantId, cleanDeviceId) as any;

    if (existingInst && (existingInst.status === "blocked" || existingInst.status === "revoked")) {
      res.status(403).json({
        error: "device_blocked",
        code: "device_blocked",
        deviceId: cleanDeviceId,
        message: `تم حظر هذا الجهاز (${cleanDeviceId}) من قِبل إدارة النظام أو المطور. يرجى مراجعة المطور لفك الحظر.`
      });
      return;
    }

    if (!existingInst) {
      const activeDevsRow = masterDb.prepare("SELECT COUNT(DISTINCT device_id) as c FROM tenant_installations WHERE tenant_id = ? AND status = 'authorized'").get(effectiveTenantId) as any;
      const currentActiveCount = Number(activeDevsRow?.c || 0);

      if (currentActiveCount >= maxDevicesAllowed) {
        res.status(403).json({
          error: "device_limit_reached",
          code: "device_limit_reached",
          deviceId: cleanDeviceId,
          maxDevices: maxDevicesAllowed,
          activeDevicesCount: currentActiveCount,
          message: `لا يمكن تسجيل الدخول من هذا الجهاز. لقد حددت الإدارة/المطور ترخيصاً لـ (${maxDevicesAllowed}) جهاز فقط لهذا الحساب وتم استنفاد العدد المسموح به. يجب أن يتم ترخيص استخدام هذا الجهاز (${cleanDeviceId}) من قبل الإدارة والمطور أولاً أو زيادة عدد الأجهزة المرخص بها للحساب.`
        });
        return;
      }

      // Automatically register newly permitted device
      try {
        const instId = req.body?.installation_id || `INST-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
        const devName = req.body?.device_name || (user.name ? `جهاز فرع (${user.name})` : `جهاز مرخص (${os.hostname()})`);
        masterDb.prepare(`
          INSERT INTO tenant_installations (
            tenant_id, installation_id, device_id, username, device_name, mode, status, last_seen_at
          ) VALUES (?, ?, ?, ?, ?, 'local', 'authorized', datetime('now', 'localtime'))
        `).run(effectiveTenantId, instId, cleanDeviceId, user.username, devName);
        checkpointDatabase(masterDb);
      } catch (insErr) {
        console.warn("Notice registering tenant installation:", insErr);
      }
    } else {
      try {
        masterDb.prepare("UPDATE tenant_installations SET last_seen_at = datetime('now', 'localtime'), sync_status = 'Connected' WHERE id = ?").run(existingInst.id);
      } catch {}
    }

    // Trigger instant branch synchronization with the main branch
    try {
      triggerDebouncedSync(50);
    } catch {}
  }

  // If developer logs in, ensure this current device is authorized in the active license
  if (user.role === "developer" || user.username?.toLowerCase() === "developer") {
    try {
      let lic = masterDb.prepare("SELECT * FROM licenses WHERE active=1 ORDER BY id DESC LIMIT 1").get() as any;
      if (lic) {
        const currentDevice = getSystemDeviceId();
        const deviceCheck = masterDb.prepare("SELECT * FROM license_devices WHERE license_id=? AND device_id=?").get(lic.id, currentDevice);
        if (!deviceCheck) {
          masterDb.prepare(`
            INSERT INTO license_devices (license_id, device_id, device_name, authorized_by, status, last_active)
            VALUES (?, ?, ?, 'مطور النظام (تسجيل مباشر)', 'authorized', datetime('now', 'localtime'))
          `).run(lic.id, currentDevice, `جهاز المطور الرئيسي (${os.hostname()})`);
        } else {
          masterDb.prepare("UPDATE license_devices SET status='authorized', last_active=datetime('now', 'localtime') WHERE id=?").run(deviceCheck.id);
        }
      }
    } catch (e) {
      console.error("Developer device auto-auth error:", e);
    }
  }

  let tenantAllowedModules: string[] | null = parseAllowedModules(user.allowed_modules);
  let effectiveBranchId = Number(user.branch_id || user.default_branch_id || 1);
  let effectiveDefaultBranchId = Number(user.default_branch_id || effectiveBranchId);
  let effectiveMustChangePassword = Boolean(user.must_change_password);
  let effectiveAllBranches = Boolean(user.can_access_all_branches);
  let effectiveManagedBranches = parseManagedBranchIds(user.managed_branch_ids);
  let effectiveRole = user.role;
  let branchMeta: any = null;

  let permSourceRow: any = user;

  runWithTenant(userTenantId, () => {
    try {
      const tRow = db
        .prepare("SELECT * FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))")
        .get(user.username) as any;
      if (tRow) {
        permSourceRow = { ...user, ...tRow };
        if (tRow.allowed_modules !== undefined && tRow.allowed_modules !== null) {
          tenantAllowedModules = parseAllowedModules(tRow.allowed_modules);
        }
        effectiveBranchId = Number(tRow.branch_id || tRow.default_branch_id || effectiveBranchId || 1);
        effectiveDefaultBranchId = Number(tRow.default_branch_id || effectiveBranchId);
        effectiveMustChangePassword = Boolean(tRow.must_change_password ?? user.must_change_password);
        effectiveAllBranches = Boolean(tRow.can_access_all_branches ?? user.can_access_all_branches);
        effectiveManagedBranches = parseManagedBranchIds(tRow.managed_branch_ids ?? user.managed_branch_ids);
        effectiveRole = tRow.role || user.role;
      }
      branchMeta = db.prepare("SELECT id, name, code, active, branch_type FROM branches WHERE id = ?").get(effectiveBranchId);
    } catch {}
  });

  if (decryptedBranch?.branch_id && Number(decryptedBranch.branch_id) > 0) {
    effectiveBranchId = Number(decryptedBranch.branch_id);
    effectiveDefaultBranchId = effectiveBranchId;
    runWithTenant(userTenantId, () => {
      try {
        branchMeta = db.prepare("SELECT id, name, code, active, branch_type FROM branches WHERE id = ?").get(effectiveBranchId);
      } catch {}
    });
  }

  if (decryptedBranch || normalizeRole(effectiveRole) === "branch_manager" || normalizeRole(effectiveRole) === "branch_website_manager") {
    if (Array.isArray(tenantAllowedModules) && !tenantAllowedModules.includes("sys_admin")) {
      tenantAllowedModules = [...tenantAllowedModules, "sys_admin"];
    }
  }

  const isSuper = isSuperAdminUser({ role: effectiveRole, username: user.username, can_access_all_branches: effectiveAllBranches });
  if (branchMeta && Number(branchMeta.active) === 0 && !isSuper) {
    res.status(403).json({
      error: "branch_inactive",
      code: "branch_inactive",
      message: `فرع (${branchMeta.name}) معطل حالياً، يرجى التواصل مع الإدارة الرئيسية`,
    });
    return;
  }

  // Verify LAN Client Device status if logging in from a LAN Client Workstation
  const rawLanDeviceId = String(req.headers?.["x-lan-device-id"] || req.body?.lan_device_id || "").trim().toUpperCase();
  const rawLanSecret = String(req.headers?.["x-lan-device-secret"] || req.body?.lan_device_secret || "").trim();
  const clientIp = (String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || req.ip || "").replace(/^::ffff:/, "") || "127.0.0.1";
  let lanDeviceRow: any = null;

  if (rawLanDeviceId) {
    ensureLanTablesInitialized();
    lanDeviceRow = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(rawLanDeviceId) as any;
    if (!lanDeviceRow) {
      res.status(403).json({
        error: "device_not_approved",
        code: "device_not_approved",
        message: "هذا الجهاز غير مسجل على الخادم الرئيسي. يرجى إرسال طلب انضمام وانتظار موافقة المدير.",
      });
      return;
    }
    if (lanDeviceRow.status === "revoked") {
      res.status(403).json({
        error: "device_revoked",
        code: "device_revoked",
        message: "تم إلغاء اعتماد هذا الجهاز من قبل المدير.",
      });
      return;
    }
    if (lanDeviceRow.status === "disabled") {
      res.status(403).json({
        error: "device_disabled",
        code: "device_disabled",
        message: "هذا الجهاز معطل حالياً من لوحة إدارة الأجهزة.",
      });
      return;
    }
    if (lanDeviceRow.status !== "approved") {
      res.status(403).json({
        error: "device_not_approved",
        code: "device_not_approved",
        message: "طلب انضمام هذا الجهاز ما زال بانتظار موافقة المدير.",
      });
      return;
    }
    if (lanDeviceRow.device_secret_hash) {
      const providedHash = crypto.createHash("sha256").update(rawLanSecret).digest("hex");
      if (!rawLanSecret || providedHash !== lanDeviceRow.device_secret_hash) {
        recordLanDeviceLog({
          deviceId: rawLanDeviceId,
          deviceName: lanDeviceRow.custom_name || lanDeviceRow.device_name,
          eventType: "security_alert",
          severity: "security",
          ipAddress: clientIp,
          username: user.username,
          message: "محاولة تسجيل دخول من جهاز فرعي برمز اقتران غير صحيح",
        });
        res.status(403).json({
          error: "device_revoked",
          code: "device_revoked",
          message: "فشل التحقق من ربط هذا الجهاز بالخادم الرئيسي. يرجى إعادة الربط.",
        });
        return;
      }
    }
  }

  const token = createSession(user.id, userTenantId, user.username);

  // Log active session in erp_sessions inside tenant scope
  const baseDeviceName = req.body.device_name || (req.headers["user-agent"] ? req.headers["user-agent"].split(" ")[0] : "متصفح الويب");
  const deviceName = lanDeviceRow ? `${lanDeviceRow.custom_name || lanDeviceRow.device_name} (${rawLanDeviceId})` : baseDeviceName;

  if (lanDeviceRow) {
    try {
      masterDb.prepare(`
        INSERT INTO lan_device_sessions (
          device_id, token, user_id, username, user_name, ip_address, login_at, last_activity_at, status
        ) VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'), 'active')
      `).run(rawLanDeviceId, token, user.id, user.username, user.name, clientIp);

      masterDb.prepare(`
        UPDATE lan_devices
        SET connection_status = 'online',
            ip_address = ?,
            last_ip = ?,
            current_user_id = ?,
            current_username = ?,
            current_user_name = ?,
            last_seen_at = datetime('now', 'localtime'),
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(clientIp, clientIp, user.id, user.username, user.name, lanDeviceRow.id);

      recordLanDeviceLog({
        deviceId: rawLanDeviceId,
        deviceName: lanDeviceRow.custom_name || lanDeviceRow.device_name,
        eventType: "login",
        severity: "info",
        userId: user.id,
        username: user.username,
        ipAddress: clientIp,
        message: `تسجيل دخول المستخدم (${user.name}) من الجهاز الفرعي (${lanDeviceRow.custom_name || lanDeviceRow.device_name})`,
      });

      broadcastLanEvent("device_online", {
        deviceId: rawLanDeviceId,
        deviceName: lanDeviceRow.custom_name || lanDeviceRow.device_name,
        ipAddress: clientIp,
        currentUser: user.name,
      });
    } catch {}
  }

  runWithTenant(userTenantId, () => {
    try {
      db.prepare(`
        INSERT INTO erp_sessions (username, device_name, login_time, status, branch_id, language)
        VALUES (?, ?, datetime('now', 'localtime'), 'نشط', ?, 'عربي')
      `).run(user.name, deviceName, effectiveBranchId);
      db.prepare(
        "INSERT INTO audit_logs (user_id, user_name, action, action_type, entity_type, details, branch_id, module, outcome, created_at) VALUES (?, ?, ?, 'login', 'auth', ?, ?, 'auth', 'success', datetime('now', 'localtime'))"
      ).run(user.id, user.name, `تسجيل دخول: ${user.name}`, `فرع #${effectiveBranchId} (${branchMeta?.name || "الفرع الرئيسي"})${lanDeviceRow ? ` • جهاز: ${lanDeviceRow.custom_name || lanDeviceRow.device_name}` : ""}`, effectiveBranchId);
    } catch (err) {
      console.error("Failed to log erp session:", err);
    }
  });

  const tenantRow = masterDb.prepare("SELECT id, tenant_code, company_name, package_name, license_expires_at FROM cloud_tenants WHERE id = ?").get(userTenantId);

  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      role: effectiveRole,
      active: Boolean(user.active),
      can_discount: Boolean(user.can_discount !== undefined && user.can_discount !== null ? user.can_discount : (isSuper || normalizeRole(effectiveRole) === "branch_accountant" || normalizeRole(effectiveRole) === "branch_manager")),
      allowed_modules: tenantAllowedModules,
      tenant_id: userTenantId,
      branch_id: effectiveBranchId,
      default_branch_id: effectiveDefaultBranchId,
      branch_name: branchMeta?.name || "الفرع الرئيسي",
      branch_code: branchMeta?.code || "MAIN-01",
      branch_active: branchMeta ? Boolean(branchMeta.active) : true,
      must_change_password: effectiveMustChangePassword,
      can_access_all_branches: isSuper,
      managed_branch_ids: effectiveManagedBranches,
      assigned_safe_id: permSourceRow?.assigned_safe_id ? Number(permSourceRow.assigned_safe_id) : null,
      ...extractGranularPermissions(permSourceRow, isSuper),
    },
    tenant: tenantRow || null,
    licenseStatus: loginLicenseInfo,
  });
});

router.get("/auth/me", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }

  const isDev = user.username?.toLowerCase() === "developer" || user.role === "developer";
  const tenantId = Number(user.tenant_id || 1);

  if (!isDev) {
    if (isLocalDesktopMode()) {
      const cfg = (masterDb.prepare("SELECT encrypted_license_snapshot FROM sync_runtime_config WHERE id = 1").get() as any) || {};
      if (cfg.encrypted_license_snapshot) {
        const snap = decryptJsonPayload<OfflineLicenseSnapshot>(cfg.encrypted_license_snapshot);
        const ver = verifyOfflineLicensePolicy(snap);
        if (!ver.allowed) {
          res.status(403).json({
            error: ver.code || "license_blocked",
            code: ver.code || "license_blocked",
            message: ver.reason || "تم انتهاء فترة ترخيص استخدام النظام.",
          });
          return;
        }
      }
    } else {
      const licenseStatus = checkLicenseStatus(undefined, tenantId);
      if (licenseStatus.blocked) {
        res.status(403).json({
          error: licenseStatus.code || "license_blocked",
          code: licenseStatus.code || "license_blocked",
          isRetentionWarning: licenseStatus.isRetentionWarning,
          retentionDaysLeft: licenseStatus.retentionDaysLeft,
          warningMessage: licenseStatus.warningMessage,
          licenseStartDate: licenseStatus.licenseStartDate,
          expiresAt: licenseStatus.expiresAt,
          message: licenseStatus.reason || "تم انتهاء فترة ترخيص استخدام النظام أو الجهاز غير مرخص. يرجى التواصل مع المطور لتمديد الترخيص."
        });
        return;
      }
    }
  }

  let meAllowedModules = parseAllowedModules(user.allowed_modules);
  if (Array.isArray(meAllowedModules) && normalizeRole(user.role) === "branch_manager" && !meAllowedModules.includes("sys_admin")) {
    meAllowedModules = [...meAllowedModules, "sys_admin"];
  }

  const meIsSuper = isSuperAdminUser(user);
  res.json({
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    active: Boolean(user.active),
    can_discount: Boolean(user.can_discount !== undefined && user.can_discount !== null ? user.can_discount : (meIsSuper || normalizeRole(user.role) === "branch_accountant" || normalizeRole(user.role) === "branch_manager")),
    allowed_modules: meAllowedModules,
    tenant_id: tenantId,
    branch_id: user.branch_id ?? 1,
    default_branch_id: user.default_branch_id ?? user.branch_id ?? 1,
    branch_name: user.branch_name || "الفرع الرئيسي",
    branch_code: user.branch_code || "MAIN-01",
    branch_active: user.branch_active !== undefined ? Boolean(user.branch_active) : true,
    must_change_password: Boolean(user.must_change_password),
    can_access_all_branches: Boolean(user.can_access_all_branches) || meIsSuper,
    managed_branch_ids: user.managed_branch_ids || [],
    assigned_safe_id: user.assigned_safe_id ? Number(user.assigned_safe_id) : null,
    ...extractGranularPermissions(user, meIsSuper),
  });
});

router.post("/auth/logout", (req, res) => {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7);
    const userId = getSessionUser(token);
    if (userId) {
      const user = masterDb.prepare("SELECT name FROM users WHERE id=?").get(userId) as any;
      if (user) {
        try {
          db.prepare(`
            UPDATE erp_sessions 
            SET status = 'خروج', logout_time = datetime('now', 'localtime') 
            WHERE username = ? AND status = 'نشط'
          `).run(user.name);
        } catch (err) {
          console.error("Failed to log erp session logout:", err);
        }
      }
    }
    try {
      const lanSess = masterDb.prepare("SELECT device_id FROM lan_device_sessions WHERE token = ?").get(token) as { device_id?: string } | undefined;
      if (lanSess?.device_id) {
        masterDb.prepare(`
          UPDATE lan_device_sessions
          SET status = 'logged_out', logout_at = datetime('now', 'localtime')
          WHERE token = ?
        `).run(token);
        masterDb.prepare(`
          UPDATE lan_devices
          SET current_user_id = NULL, current_username = NULL, current_user_name = NULL, updated_at = datetime('now', 'localtime')
          WHERE device_id = ?
        `).run(lanSess.device_id);
        recordLanDeviceLog({
          deviceId: lanSess.device_id,
          eventType: "logout",
          severity: "info",
          userId: userId || undefined,
          message: "تم تسجيل خروج المستخدم من الجهاز الفرعي",
        });
      }
    } catch {}
    deleteSession(token);
  }
  res.json({ ok: true });
});

router.post("/auth/change-password", (req, res) => {
  logger.info({ body: { ...req.body, oldPassword: "***", currentPassword: "***", newPassword: "***" } }, "Password change request received");
  try {
    const { username, oldPassword, currentPassword, newPassword } = req.body;
    const passwordToCheck = currentPassword || oldPassword;
    
    if (!passwordToCheck || !newPassword) {
      return res.status(400).json({ error: "الرجاء إدخال كلمة المرور الحالية وكلمة المرور الجديدة" });
    }

    if (String(newPassword).trim().length < 6) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تتكون من 6 أرقام أو أحرف على الأقل" });
    }

    let fullUser: any = null;

    // Prioritize username specified in request body (especially from /login interface)
    if (username && String(username).trim().length > 0) {
      const cleanUsername = String(username).trim();
      fullUser = masterDb.prepare("SELECT * FROM users WHERE LOWER(TRIM(username))=LOWER(TRIM(?))").get(cleanUsername) as any;
      if (!fullUser) {
        return res.status(404).json({ error: `اسم المستخدم (${cleanUsername}) غير موجود بالنظام` });
      }
    } else {
      const user = getAuthUser(req) as any;
      if (user?.id) {
        fullUser = masterDb.prepare("SELECT * FROM users WHERE id=?").get(user.master_user_id || user.id) as any;
      }
    }

    if (!fullUser) {
      return res.status(401).json({ error: "يرجى تحديد اسم المستخدم أو تسجيل الدخول أولاً" });
    }

    if (!fullUser.active) {
      return res.status(403).json({ error: "هذا الحساب معطل حالياً. يرجى التواصل مع مسؤول النظام." });
    }

    const ok = verifyPassword(String(passwordToCheck), fullUser.password_hash);
    if (!ok) {
      return res.status(400).json({ error: "كلمة المرور الحالية غير صحيحة" });
    }

    if (Number(fullUser.must_change_password) === 1 && String(newPassword).trim() === String(passwordToCheck).trim()) {
      return res.status(400).json({ error: "يرجى إدخال كلمة مرور جديدة مختلفة عن كلمة المرور الحالية" });
    }

    if (Number(fullUser.must_change_password) === 1 || normalizeRole(fullUser.role) === "branch_manager" || req.body.strict_policy) {
      const check = validateStrongPassword(String(newPassword).trim());
      if (!check.valid) {
        return res.status(400).json({ error: check.error });
      }
    }

    const newHash = hashPassword(String(newPassword).trim());
    masterDb.prepare("UPDATE users SET password_hash=?, must_change_password=0, failed_login_attempts=0, locked_until=NULL WHERE id=?").run(newHash, fullUser.id);
    checkpointDatabase(masterDb);
    const tId = Number(fullUser.tenant_id || 1);
    if (!isLocalDesktopMode() && tId > 1) {
      runWithTenant(tId, () => {
        try {
          db.prepare("UPDATE users SET password_hash=?, must_change_password=0, failed_login_attempts=0, locked_until=NULL WHERE LOWER(TRIM(username))=LOWER(TRIM(?))").run(newHash, fullUser.username);
          checkpointDatabase(db);
        } catch {}
      });
    } else if (isLocalDesktopMode()) {
      triggerDebouncedSync(200);
    }

    // Revoke older sessions after password change
    revokeUserSessions(tId, fullUser.username, fullUser.id);

    logger.info({ userId: fullUser.id, username: fullUser.username }, "Password changed successfully");
    res.json({ ok: true, message: "تم تغيير كلمة السر بنجاح. يمكنك الآن تسجيل الدخول بها." });
  } catch (error: any) {
    logger.error({ err: error, stack: error.stack }, "Critical error during password change");
    if (!res.headersSent) {
      res.status(500).json({ error: "حدث خطأ داخلي أثناء تغيير كلمة السر: " + error.message });
    }
  }
});

router.post("/auth/verify-supervisor", (req, res) => {
  try {
    const caller = getAuthUser(req);
    if (!caller) {
      return res.status(401).json({ error: "غير مصرح - يرجى تسجيل الدخول أولاً" });
    }
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "يرجى إدخال اسم المستخدم وكلمة المرور للمدير / المشرف" });
    }
    const user = db.prepare("SELECT * FROM users WHERE (username=? OR name=?) AND active=1").get(username, username) as any;
    if (!user || (user.role !== "admin" && user.role !== "developer" && user.role !== "accountant")) {
      return res.status(403).json({ error: "المستخدم ليس لديه صلاحية مدير أو مشرف لمنح إذن الخصم" });
    }
    const ok = verifyPassword(password, user.password_hash);
    if (!ok) {
      return res.status(401).json({ error: "كلمة المرور غير صحيحة" });
    }
    res.json({ ok: true, name: user.name, role: user.role });
  } catch (error: any) {
    res.status(500).json({ error: "حدث خطأ أثناء التحقق من الصلاحية: " + error.message });
  }
});

export default router;
