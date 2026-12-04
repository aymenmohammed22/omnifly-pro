import { seedBranchDocumentNumberingConfig } from "./branch-migration";

export type NormalizedRole =
  | "super_admin"
  | "developer"
  | "branch_manager"
  | "branch_website_manager"
  | "website_manager"
  | "branch_accountant"
  | "sales_employee"
  | "reservations_employee"
  | "visa_employee"
  | "cashier"
  | "warehouse_employee"
  | "employee";

const ROLE_ALIASES: Record<string, NormalizedRole> = {
  developer: "developer",
  "مطور": "developer",
  super_admin: "super_admin",
  admin: "super_admin",
  general_manager: "super_admin",
  manager: "super_admin",
  "مدير": "super_admin",
  "مدير عام": "super_admin",
  "مدير عام الشركة": "super_admin",
  "المدير الرئيسي": "super_admin",
  "مدير النظام": "super_admin",
  branch_manager: "branch_manager",
  "مدير فرع": "branch_manager",
  branch_website_manager: "branch_website_manager",
  "مسؤول موقع فرع": "branch_website_manager",
  "مسؤول إدارة موقع فرع": "branch_website_manager",
  "مسؤول إدارة موقع فرع محدد (مقيد بالفرع)": "branch_website_manager",
  "مدير موقع فرع": "branch_website_manager",
  website_manager: "website_manager",
  "مدير الموقع الإلكتروني": "website_manager",
  "مسؤول إدارة الموقع الإلكتروني فقط": "website_manager",
  branch_accountant: "branch_accountant",
  accountant: "branch_accountant",
  "محاسب": "branch_accountant",
  "محاسب فرع": "branch_accountant",
  sales_employee: "sales_employee",
  sales: "sales_employee",
  "موظف مبيعات": "sales_employee",
  reservations_employee: "reservations_employee",
  gds_spec: "reservations_employee",
  "موظف حجوزات": "reservations_employee",
  "مسؤول الحجوزات": "reservations_employee",
  visa_employee: "visa_employee",
  "موظف تأشيرات": "visa_employee",
  cashier: "cashier",
  "كاشير": "cashier",
  "أمين صندوق": "cashier",
  warehouse_employee: "warehouse_employee",
  storekeeper: "warehouse_employee",
  "أمين مخزن": "warehouse_employee",
  "موظف مستودع": "warehouse_employee",
  employee: "employee",
  hr: "employee",
  purchasing: "employee",
  "موظف": "employee",
};

export function normalizeRole(role?: string | null, username?: string | null): NormalizedRole {
  const uname = String(username || "").trim().toLowerCase();
  const r = String(role || "").trim().toLowerCase();
  if (uname === "developer" || r === "developer") return "developer";
  if (uname === "admin" && (!r || r === "admin" || r === "super_admin")) return "super_admin";
  if (ROLE_ALIASES[r]) return ROLE_ALIASES[r];
  return "employee";
}

export function isSuperAdminUser(user: any): boolean {
  if (!user) return false;
  const norm = normalizeRole(user.role, user.username);
  if (norm === "developer" || norm === "super_admin") return true;
  if (Number(user.can_access_all_branches) === 1 || user.can_access_all_branches === true) return true;
  return false;
}

export function isBranchManagerUser(user: any): boolean {
  if (!user) return false;
  return normalizeRole(user.role, user.username) === "branch_manager";
}

export function hasGranularPermission(user: any, permKey: string): boolean {
  if (!user) return false;
  if (isSuperAdminUser(user)) return true;
  if (!permKey) return true;
  const resolvedKey = permKey === "perm_edit_invoices" ? "perm_edit_invoice" : permKey;
  const val = user[resolvedKey];
  if (val === undefined || val === null) {
    if (resolvedKey === "perm_safes_manage" || resolvedKey === "perm_safes_operate") {
      if (isBranchManagerUser(user)) return true;
      if (normalizeRole(user.role, user.username) === "branch_accountant") {
        return hasGranularPermission(user, "perm_accounting_safes");
      }
      return false;
    }
    if (
      resolvedKey === "perm_edit_entries" ||
      resolvedKey === "perm_edit_invoice" ||
      resolvedKey === "perm_cancel_invoice" ||
      resolvedKey === "perm_close_periods" ||
      resolvedKey === "perm_approve" ||
      resolvedKey === "perm_audit"
    ) {
      return false;
    }
    return true;
  }
  return val === true || val === 1 || val === "1" || val === "true";
}

export function isSafeRestrictedUser(user: any): boolean {
  if (!user) return true;
  if (isSuperAdminUser(user)) return false;
  if (isBranchManagerUser(user)) return false;
  const norm = normalizeRole(user.role, user.username);
  if (norm === "cashier") return true;
  if (Number(user.assigned_safe_id) > 0) return true;
  if (!hasGranularPermission(user, "perm_safes_manage")) return true;
  return false;
}

export function canUserAccessSafe(user: any, safe: any): boolean {
  if (!user || !safe) return false;
  const allowedBranches = getAuthorizedBranchIds(user);
  if (allowedBranches !== null) {
    const safeBranch = Number(safe.branch_id || 1);
    if (!allowedBranches.includes(safeBranch)) return false;
  }
  if (!isSafeRestrictedUser(user)) return true;
  const userId = Number(user.id || 0);
  const assignedSafeId = Number(user.assigned_safe_id || 0);
  return (
    (userId > 0 && Number(safe.cashier_id) === userId) ||
    (assignedSafeId > 0 && Number(safe.id) === assignedSafeId)
  );
}

export function getAuthorizedSafeIds(targetDb: any, user: any): number[] | null {
  if (!user) return [];
  if (!isSafeRestrictedUser(user)) return null;
  const userId = Number(user.id || 0);
  const assignedSafeId = Number(user.assigned_safe_id || 0);
  const allowedBranches = getAuthorizedBranchIds(user);
  try {
    let sql = "SELECT id, branch_id, cashier_id FROM safes WHERE (cashier_id = ? OR id = ?)";
    const params: any[] = [userId, assignedSafeId];
    if (allowedBranches !== null) {
      if (allowedBranches.length === 0) return [];
      const ph = allowedBranches.map(() => "?").join(", ");
      sql += ` AND COALESCE(branch_id, 1) IN (${ph})`;
      params.push(...allowedBranches);
    }
    const rows = targetDb.prepare(sql).all(...params) as Array<{ id: number }>;
    return rows.map((r) => Number(r.id)).filter((id) => Number.isInteger(id) && id > 0);
  } catch {
    return assignedSafeId > 0 ? [assignedSafeId] : [];
  }
}

export function requireGranularPermission(
  user: any,
  res: any,
  permKey: string,
  errorMessage = "ليس لديك صلاحية تنفيذ هذه المهمة أو الإجراء. يرجى مراجعة المدير."
): boolean {
  if (!user) {
    res.status(401).json({ error: "غير مصرح، يرجى تسجيل الدخول أولاً" });
    return false;
  }
  if (!hasGranularPermission(user, permKey)) {
    res.status(403).json({ error: errorMessage });
    return false;
  }
  return true;
}

export function canManageBranchUsers(user: any): boolean {
  if (!user) return false;
  if (isSuperAdminUser(user)) return true;
  // Explicitly respect perm_admin_users if disabled
  if (user.perm_admin_users === false || Number(user.perm_admin_users) === 0) {
    return false;
  }
  if (isBranchManagerUser(user)) return true;
  const norm = normalizeRole(user.role, user.username);
  if (norm === "branch_manager" || norm === "branch_website_manager") return true;
  if (Number(user.can_manage_branch_users) === 1 || user.can_manage_branch_users === true) return true;
  if (Array.isArray(user.allowed_modules) && user.allowed_modules.includes("sys_admin")) return true;
  if (user.branch_id && (String(user.role).toLowerCase().includes("manager") || String(user.role).includes("مدير"))) return true;
  return false;
}

export function parseManagedBranchIds(raw: any): number[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0);
      }
    } catch {}
  }
  return [];
}

/**
 * Returns `null` when user is authorized across ALL branches (Super Admin / full access).
 * Otherwise returns an array of authorized positive branch IDs (always at least [user.branch_id || 1]).
 */
export function getAuthorizedBranchIds(user: any): number[] | null {
  if (!user) return [];
  if (isSuperAdminUser(user)) return null;
  const primary = Number(user.branch_id || user.default_branch_id || 1);
  const validPrimary = Number.isInteger(primary) && primary > 0 ? primary : 1;
  const extra = parseManagedBranchIds(user.managed_branch_ids);
  return Array.from(new Set([validPrimary, ...extra]));
}

export function getUserPrimaryBranchId(user: any): number {
  const b = Number(user?.branch_id || user?.default_branch_id || 1);
  return Number.isInteger(b) && b > 0 ? b : 1;
}

export class BranchAccessError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Resolves the branch filter for GET/list queries.
 * - Super admins get `null` (all branches) unless `requestedBranchId` is specified.
 * - Branch-restricted users MUST stay within their authorized branches. Passing another branch's ID throws BranchAccessError(403).
 */
export function resolveReadableBranchFilter(user: any, requestedBranchId?: any): number[] | null {
  const allowed = getAuthorizedBranchIds(user);
  const raw = requestedBranchId !== undefined && requestedBranchId !== null ? String(requestedBranchId).trim() : "";

  if (!raw || raw === "all" || raw === "0") {
    return allowed;
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new BranchAccessError(400, "معرّف الفرع المحدد غير صالح");
  }

  if (allowed !== null && !allowed.includes(parsed)) {
    throw new BranchAccessError(403, "غير مصرح بالوصول إلى بيانات فرع آخر");
  }

  return [parsed];
}

/**
 * Resolves the `branch_id` to write into a new record or filter a write target.
 * - Never trusts a spoofed `branch_id` from a branch-restricted user.
 */
export function resolveWritableBranchId(targetDb: any, user: any, requestedBranchId?: any): number {
  const primary = getUserPrimaryBranchId(user);
  const allowed = getAuthorizedBranchIds(user);

  let targetBranchId = primary;
  const raw = requestedBranchId !== undefined && requestedBranchId !== null ? String(requestedBranchId).trim() : "";

  if (raw !== "") {
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new BranchAccessError(400, "معرّف الفرع المحدد غير صالح");
    }
    if (allowed !== null && !allowed.includes(parsed)) {
      throw new BranchAccessError(403, "غير مصرح بتسجيل أو تعديل عمليات على فرع آخر");
    }
    targetBranchId = parsed;
  }

  if (targetDb) {
    const branchRow = targetDb.prepare("SELECT id, active FROM branches WHERE id = ?").get(targetBranchId) as any;
    if (!branchRow) {
      throw new BranchAccessError(400, `الفرع رقم ${targetBranchId} غير موجود في النظام`);
    }
    if (Number(branchRow.active) === 0 && !isSuperAdminUser(user)) {
      throw new BranchAccessError(403, "هذا الفرع معطل حالياً ولا يمكن تنفيذ عمليات عليه");
    }
  }

  return targetBranchId;
}

export function assertRecordBranchAccess(user: any, recordBranchId: any): void {
  const allowed = getAuthorizedBranchIds(user);
  if (allowed === null) return;
  const normalizedBranch = Number(recordBranchId || 1);
  if (!allowed.includes(normalizedBranch)) {
    throw new BranchAccessError(403, "غير مصرح بالوصول إلى سجل تابع لفرع آخر");
  }
}

export function buildBranchWhereClause(columnExpr: string, allowedBranchIds: number[] | null): { sql: string; params: number[] } {
  if (allowedBranchIds === null) return { sql: "", params: [] };
  if (allowedBranchIds.length === 0) return { sql: " AND 1 = 0 ", params: [] };
  if (allowedBranchIds.length === 1) {
    return { sql: ` AND COALESCE(${columnExpr}, 1) = ? `, params: [allowedBranchIds[0]] };
  }
  const placeholders = allowedBranchIds.map(() => "?").join(", ");
  return { sql: ` AND COALESCE(${columnExpr}, 1) IN (${placeholders}) `, params: allowedBranchIds };
}

export function handleBranchAccessError(res: any, err: any): boolean {
  if (err instanceof BranchAccessError) {
    res.status(err.status).json({ error: err.message });
    return true;
  }
  return false;
}

export function validateStrongPassword(password?: string | null): { valid: boolean; error?: string } {
  const pwd = String(password || "").trim();
  if (pwd.length < 6) {
    return { valid: false, error: "كلمة المرور يجب أن تتكون من 6 أرقام أو أحرف على الأقل" };
  }
  return { valid: true };
}

export function generateBranchDocumentNumberAtomic(
  targetDb: any,
  branchId: number,
  docType: string,
  fallbackPrefix: string
): { doc_number: string; seq: number; branch_id: number } {
  const cleanBranchId = Number.isInteger(Number(branchId)) && Number(branchId) > 0 ? Number(branchId) : 1;

  return targetDb.transaction(() => {
    let cfg = targetDb
      .prepare("SELECT * FROM document_numbering_config WHERE branch_id = ? AND doc_type = ?")
      .get(cleanBranchId, docType) as any;

    if (!cfg) {
      const branch = targetDb.prepare("SELECT doc_prefix, code FROM branches WHERE id = ?").get(cleanBranchId) as any;
      seedBranchDocumentNumberingConfig(targetDb, cleanBranchId, branch?.doc_prefix || branch?.code);
      cfg = targetDb
        .prepare("SELECT * FROM document_numbering_config WHERE branch_id = ? AND doc_type = ?")
        .get(cleanBranchId, docType) as any;
    }

    if (!cfg) {
      const tag = cleanBranchId === 1 ? "MAIN" : `BR${cleanBranchId}`;
      const prefix = `${fallbackPrefix}-${tag}`;
      targetDb
        .prepare(
          "INSERT INTO document_numbering_config (branch_id, doc_type, prefix, use_year, seq_length, current_seq, suffix) VALUES (?, ?, ?, 1, 5, 1, '')"
        )
        .run(cleanBranchId, docType, prefix);
      cfg = targetDb
        .prepare("SELECT * FROM document_numbering_config WHERE branch_id = ? AND doc_type = ?")
        .get(cleanBranchId, docType) as any;
    }

    const usedSeq = Math.max(1, Number(cfg.current_seq || 1));
    const seqLen = Math.max(3, Math.min(8, Number(cfg.seq_length || 5)));
    const yearPart = cfg.use_year ? `-${new Date().getFullYear()}` : "";
    const suffixPart = cfg.suffix ? `-${cfg.suffix}` : "";
    const padded = String(usedSeq).padStart(seqLen, "0");
    const docNumber = `${cfg.prefix}${yearPart}-${padded}${suffixPart}`;

    targetDb
      .prepare("UPDATE document_numbering_config SET current_seq = ? WHERE id = ?")
      .run(usedSeq + 1, cfg.id);

    return {
      doc_number: docNumber,
      seq: usedSeq,
      branch_id: cleanBranchId,
    };
  })();
}
