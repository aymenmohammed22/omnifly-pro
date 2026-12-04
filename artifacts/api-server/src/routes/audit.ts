import { Router } from "express";
import { db } from "../lib/sqlite";
import { getAuthUser } from "./auth";
import {
  buildBranchWhereClause,
  handleBranchAccessError,
  isBranchManagerUser,
  isSuperAdminUser,
  resolveReadableBranchFilter,
} from "../lib/branch-access";

const router = Router();

export function recordAuditLog({
  userId,
  userName,
  action,
  actionType = "update",
  entityType,
  entityId,
  deviceName = "DESKTOP-POS-MAIN",
  ipAddress,
  oldData,
  newData,
  details,
  branchId = 1,
  module,
  outcome = "success",
  failureReason,
}: {
  userId?: number | null;
  userName?: string | null;
  action: string;
  actionType?: "create" | "update" | "delete" | "void" | "refund" | "reissue" | "approve" | "print" | "login" | "export" | "transfer" | "security";
  entityType?: string | null;
  entityId?: number | null;
  deviceName?: string | null;
  ipAddress?: string | null;
  oldData?: any;
  newData?: any;
  details?: string | null;
  branchId?: number | null;
  module?: string | null;
  outcome?: "success" | "failed" | "denied";
  failureReason?: string | null;
}) {
  try {
    const oldJson = oldData ? (typeof oldData === "string" ? oldData : JSON.stringify(oldData, null, 2)) : null;
    const newJson = newData ? (typeof newData === "string" ? newData : JSON.stringify(newData, null, 2)) : null;
    const resolvedBranchId = branchId && Number(branchId) > 0 ? Number(branchId) : 1;

    db.prepare(`
      INSERT INTO audit_logs (
        user_id, user_name, action, action_type, entity_type, entity_id,
        device_name, ip_address, old_data, new_data, details, branch_id,
        module, outcome, failure_reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    `).run(
      userId || null,
      userName || "مستخدم النظام",
      action,
      actionType,
      entityType || null,
      entityId || null,
      deviceName || "WORKSTATION-01",
      ipAddress || "127.0.0.1",
      oldJson,
      newJson,
      details || null,
      resolvedBranchId,
      module || entityType || null,
      outcome || "success",
      failureReason || null
    );
  } catch (err) {
    console.error("Error recording audit log:", err);
  }
}

function canViewAudit(user: any): boolean {
  if (!user) return false;
  if (isSuperAdminUser(user)) return true;
  if (isBranchManagerUser(user)) return true;
  if (Boolean(user.perm_audit)) return true;
  return false;
}

router.get(["/audit-logs", "/audit"], (req, res) => {
  const user = getAuthUser(req);
  if (!canViewAudit(user)) {
    res.status(403).json({ error: "غير مصرح بالوصول إلى سجل التدقيق" });
    return;
  }

  try {
    const allowedBranches = resolveReadableBranchFilter(user, req.query.branch_id);
    const { entity_type, entity_id, action_type, module, outcome, search, user_id, date_from, date_to, limit } = req.query;

    let sql = `
      SELECT a.*, b.name as branch_name, b.code as branch_code
      FROM audit_logs a
      LEFT JOIN branches b ON b.id = COALESCE(a.branch_id, 1)
      WHERE 1=1
    `;
    const params: any[] = [];

    const branchFilter = buildBranchWhereClause("a.branch_id", allowedBranches);
    sql += branchFilter.sql;
    params.push(...branchFilter.params);

    if (user && user.role !== "developer") {
      const devIds = (db.prepare("SELECT id FROM users WHERE role = 'developer' OR username = 'developer'").all() as { id: number }[])
        .map((r) => Number(r.id))
        .filter((id) => Number.isFinite(id));
      sql += `
        AND (a.user_name NOT IN ('المطور', 'developer') OR a.user_name IS NULL)
        ${devIds.length > 0 ? `AND (a.user_id IS NULL OR a.user_id NOT IN (${devIds.join(",")}))` : ""}
        AND a.action NOT LIKE '%ترخيص%'
        AND a.action NOT LIKE '%مطور%'
      `;
    }

    if (entity_type) {
      sql += ` AND a.entity_type = ?`;
      params.push(entity_type);
    }

    if (entity_id) {
      sql += ` AND a.entity_id = ?`;
      params.push(entity_id);
    }

    if (action_type) {
      sql += ` AND a.action_type = ?`;
      params.push(action_type);
    }

    if (module) {
      sql += ` AND COALESCE(a.module, a.entity_type) = ?`;
      params.push(module);
    }

    if (outcome) {
      sql += ` AND COALESCE(a.outcome, 'success') = ?`;
      params.push(outcome);
    }

    if (user_id) {
      sql += ` AND a.user_id = ?`;
      params.push(user_id);
    }

    if (date_from) {
      sql += ` AND a.created_at >= ?`;
      params.push(`${date_from} 00:00:00`);
    }

    if (date_to) {
      sql += ` AND a.created_at <= ?`;
      params.push(`${date_to} 23:59:59`);
    }

    if (search) {
      sql += ` AND (a.action LIKE ? OR a.details LIKE ? OR a.user_name LIKE ? OR a.device_name LIKE ? OR COALESCE(b.name, '') LIKE ?)`;
      const s = `%${search}%`;
      params.push(s, s, s, s, s);
    }

    const queryLimit = Math.min(Number(limit || 200), 500);
    sql += ` ORDER BY a.created_at DESC, a.id DESC LIMIT ${queryLimit}`;

    const logs = db.prepare(sql).all(...params);
    res.json(logs);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// Specific entity activity timeline (branch-scoped)
router.get("/audit-logs/timeline/:entity_type/:entity_id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) {
    res.status(401).json({ error: "غير مصرح" });
    return;
  }
  try {
    const { entity_type, entity_id } = req.params;
    const allowedBranches = resolveReadableBranchFilter(user, req.query.branch_id);

    let sql = `
      SELECT a.*, b.name as branch_name
      FROM audit_logs a
      LEFT JOIN branches b ON b.id = COALESCE(a.branch_id, 1)
      WHERE a.entity_type = ? AND a.entity_id = ?
    `;
    const params: any[] = [entity_type, entity_id];

    const branchFilter = buildBranchWhereClause("a.branch_id", allowedBranches);
    sql += branchFilter.sql;
    params.push(...branchFilter.params);

    if (user.role !== "developer") {
      sql += `
        AND (a.user_name NOT IN ('المطور', 'developer') OR a.user_name IS NULL)
        AND (a.user_id IS NULL OR a.user_id NOT IN (SELECT id FROM users WHERE role = 'developer' OR username = 'developer'))
        AND a.action NOT LIKE '%ترخيص%'
        AND a.action NOT LIKE '%مطور%'
      `;
    }

    sql += ` ORDER BY a.created_at DESC, a.id DESC LIMIT 100`;
    const logs = db.prepare(sql).all(...params);

    res.json(logs);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// Explicit append-only protection on audit logs
router.all(["/audit-logs/:id", "/audit/:id"], (_req, res) => {
  res.status(405).json({ error: "سجلات التدقيق محمية للكتابة فقط ولا يمكن تعديلها أو حذفها" });
});

export default router;
