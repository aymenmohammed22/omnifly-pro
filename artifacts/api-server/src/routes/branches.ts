import { Router } from "express";
import {
  checkpointDatabase,
  createDoubleEntryJournal,
  db,
  getTenantDb,
  getTenantDbPath,
  hashPassword,
  isLocalDesktopMode,
  masterDb,
  revokeUserSessions,
} from "../lib/sqlite";
import { getAuthUser } from "./auth";
import { recordAuditLog } from "./audit";
import {
  assertRecordBranchAccess,
  BranchAccessError,
  buildBranchWhereClause,
  generateBranchDocumentNumberAtomic,
  getAuthorizedBranchIds,
  handleBranchAccessError,
  isBranchManagerUser,
  isSuperAdminUser,
  resolveReadableBranchFilter,
  resolveWritableBranchId,
  validateStrongPassword,
  requireGranularPermission,
} from "../lib/branch-access";
import { seedBranchDocumentNumberingConfig } from "../lib/branch-migration";
import {
  computeSingleBranchSummary,
  getBranchesEnrichedList,
} from "../lib/branch-analytics";
import { encryptLicenseToken } from "./licenses";
import { encryptBranchCode, decryptBranchCode } from "../lib/branch-code";
export { encryptBranchCode, decryptBranchCode };
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const router = Router();

// Public endpoint for inspecting and validating an encrypted branch connection code
router.post("/branches/inspect-branch-code", (req, res) => {
  try {
    const raw = req.body?.code || req.body?.branch_code;
    if (!raw) {
      res.status(400).json({ error: "كود الفرع مطلوب" });
      return;
    }
    const decrypted = decryptBranchCode(String(raw));
    if (!decrypted || decrypted.type !== "branch_connect") {
      res.status(400).json({ error: "كود ربط الفرع غير صالح أو مشفر بطريقة غير صحيحة" });
      return;
    }

    let resolvedTenantId = Number(decrypted.tenant_id || 1);
    const localMode = isLocalDesktopMode();
    let targetDb: any = masterDb;

    if (resolvedTenantId > 1 && !localMode) {
      const hasTenantRow = masterDb.prepare("SELECT id FROM cloud_tenants WHERE id = ?").get(resolvedTenantId);
      const hasTenantFile = fs.existsSync(getTenantDbPath(resolvedTenantId));
      if (!hasTenantRow && !hasTenantFile) {
        res.status(404).json({ error: "المؤسسة المرتبطة بكود الفرع غير موجودة في النظام" });
        return;
      }
      targetDb = getTenantDb(resolvedTenantId, true);
    }

    const findBranchInDb = (conn: any) => {
      let row: any = null;
      if (decrypted.branch_code) {
        row = conn
          .prepare("SELECT id, name, code, active, branch_type, city, manager_user_id FROM branches WHERE UPPER(TRIM(code)) = UPPER(TRIM(?))")
          .get(String(decrypted.branch_code)) as any;
      }
      if (!row && decrypted.branch_id) {
        const byId = conn
          .prepare("SELECT id, name, code, active, branch_type, city, manager_user_id FROM branches WHERE id = ?")
          .get(decrypted.branch_id) as any;
        if (
          byId &&
          (!decrypted.branch_code ||
            String(byId.code || "").trim().toUpperCase() === String(decrypted.branch_code).trim().toUpperCase() ||
            (decrypted.branch_name && String(byId.name || "").trim() === String(decrypted.branch_name).trim()))
        ) {
          row = byId;
        }
      }
      if (!row && decrypted.branch_name) {
        row = conn
          .prepare("SELECT id, name, code, active, branch_type, city, manager_user_id FROM branches WHERE TRIM(name) = TRIM(?)")
          .get(String(decrypted.branch_name)) as any;
      }
      return row;
    };

    let branch = findBranchInDb(targetDb);

    // Fallback scan across masterDb and all tenant databases on disk if not found in initial targetDb
    if (!branch && !localMode) {
      try {
        if (resolvedTenantId > 1) {
          const masterCandidate = findBranchInDb(masterDb);
          if (masterCandidate) {
            branch = masterCandidate;
            targetDb = masterDb;
            resolvedTenantId = 1;
          }
        }
        if (!branch) {
          const tenantIds = new Set<number>();
          const tenants = masterDb.prepare("SELECT id FROM cloud_tenants WHERE id > 1 ORDER BY id ASC").all() as Array<{ id: number }>;
          for (const t of tenants) tenantIds.add(Number(t.id));
          const tenantsDir = path.dirname(getTenantDbPath(2));
          if (fs.existsSync(tenantsDir)) {
            for (const f of fs.readdirSync(tenantsDir)) {
              const m = f.match(/^tenant_(\d+)\.db$/i);
              if (m && Number(m[1]) > 1) tenantIds.add(Number(m[1]));
            }
          }
          for (const tid of tenantIds) {
            if (tid === resolvedTenantId || !fs.existsSync(getTenantDbPath(tid))) continue;
            const tDb = getTenantDb(tid, true);
            const candidate = findBranchInDb(tDb);
            if (candidate) {
              branch = candidate;
              targetDb = tDb;
              resolvedTenantId = tid;
              break;
            }
          }
        }
      } catch {}
    }

    if (!branch) {
      res.status(404).json({ error: "الفرع المرتبط بهذا الكود غير موجود في النظام" });
      return;
    }

    if (Number(branch.active) === 0) {
      res.status(403).json({ error: "هذا الفرع معطل حالياً ولا يمكن تسجيل الدخول إليه" });
      return;
    }

    let managerUsername = String(decrypted.manager_username || "").trim();
    if (!managerUsername) {
      try {
        const mgrUser =
          (branch.manager_user_id
            ? (targetDb.prepare("SELECT username FROM users WHERE id = ? AND active = 1").get(branch.manager_user_id) as any)
            : null) ||
          (targetDb.prepare("SELECT username FROM users WHERE COALESCE(branch_id, default_branch_id, 1) = ? AND LOWER(TRIM(role)) = 'branch_manager' AND active = 1 ORDER BY id ASC LIMIT 1").get(branch.id) as any) ||
          (targetDb.prepare("SELECT username FROM users WHERE COALESCE(branch_id, default_branch_id, 1) = ? AND LOWER(TRIM(role)) != 'developer' AND active = 1 ORDER BY id ASC LIMIT 1").get(branch.id) as any);
        if (mgrUser?.username) {
          managerUsername = String(mgrUser.username);
        }
      } catch {}
    }

    res.json({
      valid: true,
      branch_id: branch.id,
      branch_name: branch.name,
      branch_code: branch.code,
      city: branch.city,
      manager_username: managerUsername,
      manager_password: decrypted.manager_password || "",
      tenant_id: resolvedTenantId,
      message: `تم التحقق بنجاح من كود فرع: ${branch.name} (${branch.code})`
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

function requireAuthenticated(req: any, res: any): any | null {
  const user = getAuthUser(req);
  if (!user) {
    res.status(401).json({ error: "غير مصرح، يرجى تسجيل الدخول" });
    return null;
  }
  return user;
}

function requireSuperAdmin(req: any, res: any): any | null {
  const user = requireAuthenticated(req, res);
  if (!user) return null;
  if (!isSuperAdminUser(user)) {
    res.status(403).json({ error: "هذه العملية متاحة لمدير النظام الرئيسي فقط" });
    return null;
  }
  if (!requireGranularPermission(user, res, "perm_admin_settings", "ليس لديك صلاحية إدارة وتعديل الفروع وإعدادات النظام")) {
    return null;
  }
  return user;
}

function revokeAllUsersOfBranch(tenantId: number, branchId: number) {
  try {
    const branchUsers = db
      .prepare(
        "SELECT id, username, role, COALESCE(can_access_all_branches, 0) as can_access_all_branches FROM users WHERE COALESCE(branch_id, default_branch_id, 1) = ?"
      )
      .all(branchId) as any[];
    for (const u of branchUsers) {
      if (!isSuperAdminUser(u)) {
        revokeUserSessions(tenantId, u.username);
      }
    }
  } catch {}
}

function findBranchAcrossDatabases(branchId: number): { branch: any; dbConn: any } {
  let branch: any = null;
  let conn: any = db;
  try {
    branch = db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId);
  } catch {}
  if (!branch && !isLocalDesktopMode()) {
    try {
      branch = masterDb.prepare("SELECT * FROM branches WHERE id = ?").get(branchId);
      if (branch) conn = masterDb;
    } catch {}
  }
  if (!branch && !isLocalDesktopMode()) {
    try {
      const tenantsDir = path.dirname(getTenantDbPath(2));
      if (fs.existsSync(tenantsDir)) {
        for (const f of fs.readdirSync(tenantsDir)) {
          const m = f.match(/^tenant_(\d+)\.db$/i);
          if (m) {
            const tid = Number(m[1]);
            const tDb = getTenantDb(tid, true);
            const cand = tDb.prepare("SELECT * FROM branches WHERE id = ?").get(branchId);
            if (cand) {
              branch = cand;
              conn = tDb;
              break;
            }
          }
        }
      }
    } catch {}
  }
  return { branch, dbConn: conn };
}

// ---------------------------------------------------------------------------
// 1. CENTRAL OVERVIEW & COMPARISON DASHBOARD (Real DB Aggregates Only)
// ---------------------------------------------------------------------------
router.get("/branches/central/overview", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;

  try {
    const {
      date_from,
      date_to,
      branch_id,
      operation_type = "all",
      status = "all",
      search = "",
      sort_by = "gross_sales",
      sort_dir = "desc",
    } = req.query as Record<string, string>;

    const allowedBranches = resolveReadableBranchFilter(user, branch_id);
    let branches = getBranchesEnrichedList(db, allowedBranches);

    if (status === "active") {
      branches = branches.filter((b) => Boolean(b.active));
    } else if (status === "inactive") {
      branches = branches.filter((b) => !Boolean(b.active));
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      branches = branches.filter(
        (b) =>
          String(b.name || "").toLowerCase().includes(q) ||
          String(b.code || "").toLowerCase().includes(q) ||
          String(b.city || "").toLowerCase().includes(q) ||
          String(b.manager_name || "").toLowerCase().includes(q)
      );
    }

    const summaries = branches.map((b) =>
      computeSingleBranchSummary(db, b, {
        dateFrom: date_from,
        dateTo: date_to,
        operationType: operation_type || "all",
      })
    );

    const sortableKeys = new Set([
      "gross_sales",
      "collected_revenues",
      "net_profit",
      "expenses_total",
      "safes_balance",
      "bookings_count",
      "visas_count",
      "invoices_count",
      "users_count",
      "name",
    ]);
    const sortKey = sortableKeys.has(sort_by) ? sort_by : "gross_sales";
    const dir = sort_dir === "asc" ? 1 : -1;

    summaries.sort((a: any, b: any) => {
      if (sortKey === "name") {
        return String(a.name).localeCompare(String(b.name), "ar") * dir;
      }
      return (Number(a[sortKey] || 0) - Number(b[sortKey] || 0)) * dir;
    });

    const totals = summaries.reduce(
      (acc, row) => {
        acc.total_branches += 1;
        if (row.active) acc.active_branches += 1;
        else acc.inactive_branches += 1;
        acc.gross_sales += row.gross_sales;
        acc.collected_revenues += row.collected_revenues;
        acc.expenses_total += row.expenses_total;
        acc.net_profit += row.net_profit;
        acc.safes_balance += row.safes_balance;
        acc.bookings_count += row.bookings_count;
        acc.flights_count += row.flights_count;
        acc.visas_count += row.visas_count;
        acc.hotels_count += row.hotels_count;
        acc.invoices_count += row.invoices_count;
        acc.pos_orders_count += row.pos_orders_count;
        acc.users_count += row.users_count;
        acc.employees_count += row.employees_count;
        acc.warehouses_count += row.warehouses_count;
        acc.active_shifts_count += row.active_shifts_count;
        acc.inventory_valuation += row.inventory_valuation;
        return acc;
      },
      {
        total_branches: 0,
        active_branches: 0,
        inactive_branches: 0,
        gross_sales: 0,
        collected_revenues: 0,
        expenses_total: 0,
        net_profit: 0,
        safes_balance: 0,
        bookings_count: 0,
        flights_count: 0,
        visas_count: 0,
        hotels_count: 0,
        invoices_count: 0,
        pos_orders_count: 0,
        users_count: 0,
        employees_count: 0,
        warehouses_count: 0,
        active_shifts_count: 0,
        inventory_valuation: 0,
      }
    );

    const pendingCashTransfers =
      (
        db
          .prepare(
            "SELECT COUNT(*) as c FROM branch_cash_transfers WHERE status IN ('pending_approval', 'approved', 'in_progress')"
          )
          .get() as any
      )?.c || 0;
    const pendingInventoryTransfers =
      (
        db
          .prepare(
            "SELECT COUNT(*) as c FROM branch_inventory_transfers WHERE status IN ('pending_approval', 'approved', 'in_progress')"
          )
          .get() as any
      )?.c || 0;

    res.json({
      is_super_admin: isSuperAdminUser(user),
      filters: { date_from: date_from || null, date_to: date_to || null, operation_type, status },
      kpis: {
        ...totals,
        gross_sales: Math.round(totals.gross_sales * 100) / 100,
        collected_revenues: Math.round(totals.collected_revenues * 100) / 100,
        expenses_total: Math.round(totals.expenses_total * 100) / 100,
        net_profit: Math.round(totals.net_profit * 100) / 100,
        safes_balance: Math.round(totals.safes_balance * 100) / 100,
        inventory_valuation: Math.round(totals.inventory_valuation * 100) / 100,
        pending_cash_transfers: pendingCashTransfers,
        pending_inventory_transfers: pendingInventoryTransfers,
      },
      branches: summaries,
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2. INTER-BRANCH CASH TRANSFERS WORKFLOW
// ---------------------------------------------------------------------------
router.get("/branches/transfers/cash", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;

  try {
    const allowed = resolveReadableBranchFilter(user, req.query.branch_id);
    const { status } = req.query as Record<string, string>;

    let sql = `
      SELECT t.*,
             fb.name as from_branch_name, fb.code as from_branch_code,
             tb.name as to_branch_name, tb.code as to_branch_code,
             fs.name as from_safe_name, fs.balance as from_safe_balance,
             ts.name as to_safe_name, ts.balance as to_safe_balance
      FROM branch_cash_transfers t
      LEFT JOIN branches fb ON fb.id = t.from_branch_id
      LEFT JOIN branches tb ON tb.id = t.to_branch_id
      LEFT JOIN safes fs ON fs.id = t.from_safe_id
      LEFT JOIN safes ts ON ts.id = t.to_safe_id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (allowed !== null) {
      if (allowed.length === 0) {
        res.json([]);
        return;
      }
      const ph = allowed.map(() => "?").join(",");
      sql += ` AND (t.from_branch_id IN (${ph}) OR t.to_branch_id IN (${ph})) `;
      params.push(...allowed, ...allowed);
    }

    if (status && status !== "all") {
      sql += ` AND t.status = ? `;
      params.push(status);
    }

    sql += ` ORDER BY t.id DESC LIMIT 200`;
    const rows = db.prepare(sql).all(...params);
    res.json(rows);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.post("/branches/transfers/cash", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_travel_branches", "ليس لديك صلاحية إنشاء طلبات التحويل النقدي بين الفروع")) return;

  try {
    const {
      from_branch_id,
      to_branch_id,
      from_safe_id,
      to_safe_id,
      amount,
      currency = "SAR",
      exchange_rate = 1,
      transfer_date,
      reason,
      notes,
      submit_for_approval = true,
    } = req.body;

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      res.status(400).json({ error: "يجب إدخال مبلغ تحويل صحيح أكبر من صفر" });
      return;
    }

    const srcBranchId = resolveWritableBranchId(db, user, from_branch_id);
    const dstBranchId = Number(to_branch_id);
    if (!Number.isInteger(dstBranchId) || dstBranchId <= 0) {
      res.status(400).json({ error: "يجب تحديد الفرع المستلم للتحويل" });
      return;
    }
    if (srcBranchId === dstBranchId && Number(from_safe_id) === Number(to_safe_id)) {
      res.status(400).json({ error: "لا يمكن التحويل من نفس الصندوق إلى نفسه" });
      return;
    }

    const dstBranch = db.prepare("SELECT id, name, active FROM branches WHERE id = ?").get(dstBranchId) as any;
    if (!dstBranch) {
      res.status(404).json({ error: "الفرع المستلم غير موجود" });
      return;
    }
    if (Number(dstBranch.active) === 0) {
      res.status(400).json({ error: "لا يمكن التحويل إلى فرع معطل" });
      return;
    }

    const srcSafe = db
      .prepare("SELECT * FROM safes WHERE id = ? AND COALESCE(branch_id, 1) = ?")
      .get(Number(from_safe_id), srcBranchId) as any;
    if (!srcSafe) {
      res.status(400).json({ error: "الصندوق المرسل غير موجود أو لا يتبع للفرع المرسل" });
      return;
    }

    const dstSafe = db
      .prepare("SELECT * FROM safes WHERE id = ? AND COALESCE(branch_id, 1) = ?")
      .get(Number(to_safe_id), dstBranchId) as any;
    if (!dstSafe) {
      res.status(400).json({ error: "الصندوق المستلم غير موجود أو لا يتبع للفرع المستلم" });
      return;
    }

    if (Number(srcSafe.balance || 0) < numAmount) {
      res.status(400).json({
        error: `رصيد الصندوق المرسل (${srcSafe.name}) غير كافٍ: المتاح ${Number(srcSafe.balance || 0).toLocaleString()}`,
      });
      return;
    }

    const initialStatus = submit_for_approval ? "pending_approval" : "draft";
    const docNum = generateBranchDocumentNumberAtomic(db, srcBranchId, "cash_transfer", "CTRF").doc_number;
    const tDate = transfer_date || new Date().toISOString().slice(0, 10);

    const r = db.prepare(`
      INSERT INTO branch_cash_transfers (
        transfer_number, from_branch_id, to_branch_id, from_safe_id, to_safe_id,
        amount, currency, exchange_rate, transfer_date, reason, notes, status,
        created_by_user_id, created_by_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      docNum,
      srcBranchId,
      dstBranchId,
      srcSafe.id,
      dstSafe.id,
      numAmount,
      currency || "SAR",
      Number(exchange_rate || 1),
      tDate,
      reason ?? null,
      notes ?? null,
      initialStatus,
      user.id,
      user.name
    );

    const createdId = Number(r.lastInsertRowid);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إنشاء طلب تحويل نقدي بين الفروع (${docNum})`,
      actionType: "transfer",
      entityType: "branch_cash_transfers",
      entityId: createdId,
      branchId: srcBranchId,
      module: "transfers",
      details: `تحويل ${numAmount} ${currency} من فرع #${srcBranchId} (${srcSafe.name}) إلى فرع #${dstBranchId} (${dstSafe.name}) - الحالة: ${initialStatus}`,
    });

    const created = db
      .prepare(
        `SELECT t.*, fb.name as from_branch_name, tb.name as to_branch_name, fs.name as from_safe_name, ts.name as to_safe_name
         FROM branch_cash_transfers t
         LEFT JOIN branches fb ON fb.id = t.from_branch_id
         LEFT JOIN branches tb ON tb.id = t.to_branch_id
         LEFT JOIN safes fs ON fs.id = t.from_safe_id
         LEFT JOIN safes ts ON ts.id = t.to_safe_id
         WHERE t.id = ?`
      )
      .get(createdId);
    res.status(201).json(created);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.post("/branches/transfers/cash/:id/action", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;

  try {
    const transferId = Number(req.params.id);
    const { action, reason } = req.body as { action: string; reason?: string };
    const validActions = ["submit", "approve", "in_progress", "complete", "reject", "cancel"];
    if (!validActions.includes(action)) {
      res.status(400).json({ error: "إجراء غير مدعوم" });
      return;
    }

    const result = db.transaction(() => {
      const tr = db.prepare("SELECT * FROM branch_cash_transfers WHERE id = ?").get(transferId) as any;
      if (!tr) throw new BranchAccessError(404, "طلب التحويل النقدي غير موجود");

      const isSuper = isSuperAdminUser(user);
      const canApprove = isSuper || Boolean(user.perm_approve);
      const allowed = getAuthorizedBranchIds(user);
      const isInvolved =
        allowed === null || allowed.includes(Number(tr.from_branch_id)) || allowed.includes(Number(tr.to_branch_id));

      if (!isInvolved) {
        throw new BranchAccessError(403, "غير مصرح بالوصول إلى هذا التحويل");
      }

      if (tr.status === "completed" || tr.status === "rejected" || tr.status === "cancelled") {
        throw new BranchAccessError(400, `لا يمكن تنفيذ الإجراء لأن التحويل في حالة نهائية (${tr.status})`);
      }

      if (action === "submit") {
        if (tr.status !== "draft") throw new BranchAccessError(400, "يمكن إرسال المسودات للاعتماد فقط");
        db.prepare(
          "UPDATE branch_cash_transfers SET status = 'pending_approval', updated_at = datetime('now', 'localtime') WHERE id = ?"
        ).run(transferId);
      } else if (action === "approve") {
        if (!canApprove) throw new BranchAccessError(403, "صلاحية الاعتماد مطلوبة للموافقة على التحويل");
        if (tr.status !== "pending_approval" && tr.status !== "draft") {
          throw new BranchAccessError(400, "الطلب ليس في انتظار الاعتماد");
        }
        db.prepare(
          `UPDATE branch_cash_transfers
           SET status = 'approved', approved_by_user_id = ?, approved_by_name = ?, approved_at = datetime('now', 'localtime'),
               updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        ).run(user.id, user.name, transferId);
      } else if (action === "in_progress") {
        if (tr.status !== "approved") throw new BranchAccessError(400, "يجب اعتماد التحويل أولاً قبل بدء التنفيذ");
        db.prepare(
          "UPDATE branch_cash_transfers SET status = 'in_progress', updated_at = datetime('now', 'localtime') WHERE id = ?"
        ).run(transferId);
      } else if (action === "reject") {
        if (!canApprove) throw new BranchAccessError(403, "صلاحية الاعتماد مطلوبة لرفض التحويل");
        db.prepare(
          `UPDATE branch_cash_transfers
           SET status = 'rejected', rejected_reason = ?, approved_by_user_id = ?, approved_by_name = ?,
               approved_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        ).run(reason || "مرفوض من الإدارة", user.id, user.name, transferId);
      } else if (action === "cancel") {
        if (!isSuper && Number(tr.created_by_user_id) !== Number(user.id) && !isBranchManagerUser(user)) {
          throw new BranchAccessError(403, "غير مصرح بإلغاء هذا التحويل");
        }
        db.prepare(
          `UPDATE branch_cash_transfers
           SET status = 'cancelled', rejected_reason = COALESCE(?, rejected_reason), updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        ).run(reason || "تم الإلغاء", transferId);
      } else if (action === "complete") {
        if (!isSuper && !isBranchManagerUser(user) && !canApprove) {
          throw new BranchAccessError(403, "غير مصرح بإتمام التحويل النقدي");
        }
        if (tr.status !== "approved" && tr.status !== "in_progress") {
          throw new BranchAccessError(400, "يجب اعتماد التحويل أولاً قبل إتمامه وترحيله مالياً");
        }

        const fromSafe = db.prepare("SELECT * FROM safes WHERE id = ?").get(tr.from_safe_id) as any;
        const toSafe = db.prepare("SELECT * FROM safes WHERE id = ?").get(tr.to_safe_id) as any;
        if (!fromSafe || !toSafe) throw new BranchAccessError(400, "أحد الصناديق غير موجود");

        const amt = Number(tr.amount);
        if (Number(fromSafe.balance || 0) < amt) {
          throw new BranchAccessError(
            400,
            `الرصيد الحالي في الصندوق المرسل (${fromSafe.name}) غير كافٍ: ${Number(fromSafe.balance || 0)}`
          );
        }

        db.prepare("UPDATE safes SET balance = balance - ? WHERE id = ?").run(amt, fromSafe.id);
        db.prepare("UPDATE safes SET balance = balance + ? WHERE id = ?").run(amt, toSafe.id);

        const txBase = `${tr.transfer_number}-${Date.now().toString().slice(-4)}`;
        db.prepare(`
          INSERT INTO safe_transactions (transaction_number, safe_id, safe_name, date, user_id, user_name, amount, currency, statement, reference_number, operation_type)
          VALUES (?, ?, ?, datetime('now', 'localtime'), ?, ?, ?, ?, ?, ?, 'transfer_out')
        `).run(
          `OUT-${txBase}`,
          fromSafe.id,
          fromSafe.name,
          user.id,
          user.name,
          -amt,
          tr.currency || "SAR",
          `تحويل نقدي صادر إلى فرع #${tr.to_branch_id} (${toSafe.name}) - ${tr.transfer_number}`,
          tr.transfer_number
        );

        db.prepare(`
          INSERT INTO safe_transactions (transaction_number, safe_id, safe_name, date, user_id, user_name, amount, currency, statement, reference_number, operation_type)
          VALUES (?, ?, ?, datetime('now', 'localtime'), ?, ?, ?, ?, ?, ?, 'transfer_in')
        `).run(
          `IN-${txBase}`,
          toSafe.id,
          toSafe.name,
          user.id,
          user.name,
          amt,
          tr.currency || "SAR",
          `تحويل نقدي وارد من فرع #${tr.from_branch_id} (${fromSafe.name}) - ${tr.transfer_number}`,
          tr.transfer_number
        );

        let journalEntryId: number | null = null;
        try {
          const fromAcc = fromSafe.account_code || "11100";
          const toAcc = toSafe.account_code || "11101";
          const accExistsFrom = db.prepare("SELECT code FROM accounts WHERE code = ?").get(fromAcc);
          const accExistsTo = db.prepare("SELECT code FROM accounts WHERE code = ?").get(toAcc);
          if (accExistsFrom && accExistsTo) {
            journalEntryId = createDoubleEntryJournal(
              tr.transfer_date || new Date().toISOString().slice(0, 10),
              `تحويل نقدي بين الفروع ${tr.transfer_number}: من ${fromSafe.name} إلى ${toSafe.name}`,
              "branch_cash_transfer",
              transferId,
              [
                {
                  account_code: toAcc,
                  debit: amt,
                  credit: 0,
                  description: `وارد تحويل نقدي للفرع #${tr.to_branch_id} (${toSafe.name})`,
                },
                {
                  account_code: fromAcc,
                  debit: 0,
                  credit: amt,
                  description: `صادر تحويل نقدي من الفرع #${tr.from_branch_id} (${fromSafe.name})`,
                },
              ],
              { currency: tr.currency || "SAR", reference_no: tr.transfer_number, doc_type: "تحويل نقدي بين الفروع" }
            );
            if (journalEntryId) {
              db.prepare("UPDATE journal_entries SET branch_id = ?, user_id = ? WHERE id = ?").run(
                tr.from_branch_id,
                user.id,
                journalEntryId
              );
            }
          }
        } catch (jErr) {
          console.warn("Cash transfer journal entry note:", jErr);
        }

        db.prepare(
          `UPDATE branch_cash_transfers
           SET status = 'completed', journal_entry_id = ?, completed_by_user_id = ?, completed_by_name = ?,
               completed_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        ).run(journalEntryId, user.id, user.name, transferId);
      }

      return db
        .prepare(
          `SELECT t.*, fb.name as from_branch_name, tb.name as to_branch_name, fs.name as from_safe_name, ts.name as to_safe_name
           FROM branch_cash_transfers t
           LEFT JOIN branches fb ON fb.id = t.from_branch_id
           LEFT JOIN branches tb ON tb.id = t.to_branch_id
           LEFT JOIN safes fs ON fs.id = t.from_safe_id
           LEFT JOIN safes ts ON ts.id = t.to_safe_id
           WHERE t.id = ?`
        )
        .get(transferId);
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحديث حالة تحويل نقدي (${result.transfer_number}): ${action}`,
      actionType: action === "approve" ? "approve" : "transfer",
      entityType: "branch_cash_transfers",
      entityId: transferId,
      branchId: Number(result.from_branch_id || 1),
      module: "transfers",
      details: `الحالة الجديدة: ${result.status}${reason ? ` - السبب: ${reason}` : ""}`,
    });

    res.json(result);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 3. INTER-BRANCH INVENTORY TRANSFERS WORKFLOW
// ---------------------------------------------------------------------------
router.get("/branches/transfers/inventory", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;

  try {
    const allowed = resolveReadableBranchFilter(user, req.query.branch_id);
    const { status } = req.query as Record<string, string>;

    let sql = `
      SELECT t.*,
             fb.name as from_branch_name, tb.name as to_branch_name,
             fw.name as from_warehouse_name, tw.name as to_warehouse_name
      FROM branch_inventory_transfers t
      LEFT JOIN branches fb ON fb.id = t.from_branch_id
      LEFT JOIN branches tb ON tb.id = t.to_branch_id
      LEFT JOIN warehouses fw ON fw.id = t.from_warehouse_id
      LEFT JOIN warehouses tw ON tw.id = t.to_warehouse_id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (allowed !== null) {
      if (allowed.length === 0) {
        res.json([]);
        return;
      }
      const ph = allowed.map(() => "?").join(",");
      sql += ` AND (t.from_branch_id IN (${ph}) OR t.to_branch_id IN (${ph})) `;
      params.push(...allowed, ...allowed);
    }

    if (status && status !== "all") {
      sql += ` AND t.status = ? `;
      params.push(status);
    }

    sql += ` ORDER BY t.id DESC LIMIT 200`;
    const rows = db.prepare(sql).all(...params) as any[];
    const stmtItems = db.prepare("SELECT * FROM branch_inventory_transfer_items WHERE transfer_id = ?");
    for (const row of rows) {
      row.items = stmtItems.all(row.id);
    }
    res.json(rows);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.post("/branches/transfers/inventory", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_travel_branches", "ليس لديك صلاحية إنشاء طلبات التحويل المخزني بين الفروع")) return;

  try {
    const {
      from_branch_id,
      to_branch_id,
      from_warehouse_id,
      to_warehouse_id,
      transfer_date,
      notes,
      items,
      submit_for_approval = true,
    } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: "يجب إضافة صنف واحد على الأقل للتحويل المخزني" });
      return;
    }

    const srcBranchId = resolveWritableBranchId(db, user, from_branch_id);
    const dstBranchId = Number(to_branch_id);
    if (!Number.isInteger(dstBranchId) || dstBranchId <= 0) {
      res.status(400).json({ error: "يجب تحديد الفرع المستلم" });
      return;
    }

    const fromWh = db
      .prepare("SELECT * FROM warehouses WHERE id = ? AND COALESCE(branch_id, 1) = ?")
      .get(Number(from_warehouse_id), srcBranchId) as any;
    if (!fromWh) {
      res.status(400).json({ error: "المستودع المرسل غير موجود أو لا يتبع للفرع المرسل" });
      return;
    }

    const toWh = db
      .prepare("SELECT * FROM warehouses WHERE id = ? AND COALESCE(branch_id, 1) = ?")
      .get(Number(to_warehouse_id), dstBranchId) as any;
    if (!toWh) {
      res.status(400).json({ error: "المستودع المستلم غير موجود أو لا يتبع للفرع المستلم" });
      return;
    }
    if (Number(fromWh.id) === Number(toWh.id)) {
      res.status(400).json({ error: "لا يمكن التحويل من المستودع إلى نفسه" });
      return;
    }

    const created = db.transaction(() => {
      const docNum = generateBranchDocumentNumberAtomic(db, srcBranchId, "inventory_transfer", "ITRF").doc_number;
      const initialStatus = submit_for_approval ? "pending_approval" : "draft";
      const tDate = transfer_date || new Date().toISOString().slice(0, 10);

      const r = db
        .prepare(
          `INSERT INTO branch_inventory_transfers (
            transfer_number, from_branch_id, to_branch_id, from_warehouse_id, to_warehouse_id,
            transfer_date, notes, status, created_by_user_id, created_by_name
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(docNum, srcBranchId, dstBranchId, fromWh.id, toWh.id, tDate, notes ?? null, initialStatus, user.id, user.name);

      const transferId = Number(r.lastInsertRowid);
      const insItem = db.prepare(
        "INSERT INTO branch_inventory_transfer_items (transfer_id, product_id, product_name, quantity, unit_cost, total_cost) VALUES (?, ?, ?, ?, ?, ?)"
      );

      for (const item of items) {
        const pid = Number(item.product_id);
        const qty = Number(item.quantity);
        if (!Number.isInteger(pid) || pid <= 0 || !Number.isFinite(qty) || qty <= 0) {
          throw new BranchAccessError(400, "بيانات الصنف أو الكمية غير صالحة");
        }
        const prod = db.prepare("SELECT id, name, cost, price, stock FROM products WHERE id = ?").get(pid) as any;
        if (!prod) throw new BranchAccessError(404, `الصنف #${pid} غير موجود`);
        const unitCost = Number(item.unit_cost !== undefined ? item.unit_cost : prod.cost ?? prod.price ?? 0);
        insItem.run(transferId, pid, prod.name, qty, unitCost, unitCost * qty);
      }

      const full = db
        .prepare(
          `SELECT t.*, fb.name as from_branch_name, tb.name as to_branch_name, fw.name as from_warehouse_name, tw.name as to_warehouse_name
           FROM branch_inventory_transfers t
           LEFT JOIN branches fb ON fb.id = t.from_branch_id
           LEFT JOIN branches tb ON tb.id = t.to_branch_id
           LEFT JOIN warehouses fw ON fw.id = t.from_warehouse_id
           LEFT JOIN warehouses tw ON tw.id = t.to_warehouse_id
           WHERE t.id = ?`
        )
        .get(transferId) as any;
      full.items = db.prepare("SELECT * FROM branch_inventory_transfer_items WHERE transfer_id = ?").all(transferId);
      return full;
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إنشاء طلب تحويل مخزني (${created.transfer_number})`,
      actionType: "transfer",
      entityType: "branch_inventory_transfers",
      entityId: created.id,
      branchId: srcBranchId,
      module: "transfers",
      details: `تحويل مخزني من (${fromWh.name}) إلى (${toWh.name}) بعدد ${created.items.length} أصناف`,
    });

    res.status(201).json(created);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.post("/branches/transfers/inventory/:id/action", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;

  try {
    const transferId = Number(req.params.id);
    const { action, reason, receiving_notes } = req.body as {
      action: string;
      reason?: string;
      receiving_notes?: string;
    };
    const validActions = ["submit", "approve", "in_progress", "complete", "reject", "cancel"];
    if (!validActions.includes(action)) {
      res.status(400).json({ error: "إجراء غير مدعوم" });
      return;
    }

    const result = db.transaction(() => {
      const tr = db.prepare("SELECT * FROM branch_inventory_transfers WHERE id = ?").get(transferId) as any;
      if (!tr) throw new BranchAccessError(404, "التحويل المخزني غير موجود");

      const isSuper = isSuperAdminUser(user);
      const canApprove = isSuper || Boolean(user.perm_approve);
      const allowed = getAuthorizedBranchIds(user);
      const isInvolved =
        allowed === null || allowed.includes(Number(tr.from_branch_id)) || allowed.includes(Number(tr.to_branch_id));
      if (!isInvolved) throw new BranchAccessError(403, "غير مصرح بالوصول إلى هذا التحويل");

      if (tr.status === "completed" || tr.status === "rejected" || tr.status === "cancelled") {
        throw new BranchAccessError(400, `لا يمكن تعديل التحويل في حالته الحالية (${tr.status})`);
      }

      if (action === "submit") {
        if (tr.status !== "draft") throw new BranchAccessError(400, "يمكن إرسال المسودات فقط");
        db.prepare(
          "UPDATE branch_inventory_transfers SET status = 'pending_approval', updated_at = datetime('now', 'localtime') WHERE id = ?"
        ).run(transferId);
      } else if (action === "approve") {
        if (!canApprove) throw new BranchAccessError(403, "صلاحية الاعتماد مطلوبة");
        db.prepare(
          "UPDATE branch_inventory_transfers SET status = 'approved', approved_by_name = ?, approved_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime') WHERE id = ?"
        ).run(user.name, transferId);
      } else if (action === "in_progress") {
        if (tr.status !== "approved") throw new BranchAccessError(400, "يجب اعتماد التحويل أولاً");
        db.prepare(
          "UPDATE branch_inventory_transfers SET status = 'in_progress', updated_at = datetime('now', 'localtime') WHERE id = ?"
        ).run(transferId);
      } else if (action === "reject") {
        if (!canApprove) throw new BranchAccessError(403, "صلاحية الاعتماد مطلوبة");
        db.prepare(
          "UPDATE branch_inventory_transfers SET status = 'rejected', rejected_reason = ?, approved_by_name = ?, approved_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime') WHERE id = ?"
        ).run(reason || "مرفوض", user.name, transferId);
      } else if (action === "cancel") {
        db.prepare(
          "UPDATE branch_inventory_transfers SET status = 'cancelled', rejected_reason = COALESCE(?, rejected_reason), updated_at = datetime('now', 'localtime') WHERE id = ?"
        ).run(reason || "ملغى", transferId);
      } else if (action === "complete") {
        if (tr.status !== "approved" && tr.status !== "in_progress") {
          throw new BranchAccessError(400, "يجب اعتماد التحويل أولاً قبل تأكيد الاستلام");
        }
        const items = db
          .prepare("SELECT * FROM branch_inventory_transfer_items WHERE transfer_id = ?")
          .all(transferId) as any[];

        for (const item of items) {
          let srcRow = db
            .prepare("SELECT * FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?")
            .get(tr.from_warehouse_id, item.product_id) as any;

          if (!srcRow && Number(tr.from_branch_id) === 1) {
            const prod = db.prepare("SELECT stock FROM products WHERE id = ?").get(item.product_id) as any;
            const seedQty = Number(prod?.stock || 0);
            db.prepare("INSERT OR IGNORE INTO warehouse_stocks (warehouse_id, product_id, stock) VALUES (?, ?, ?)").run(
              tr.from_warehouse_id,
              item.product_id,
              seedQty
            );
            srcRow = db
              .prepare("SELECT * FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?")
              .get(tr.from_warehouse_id, item.product_id) as any;
          }

          const srcAvailable = Number(srcRow?.stock || 0);
          const qty = Number(item.quantity);
          if (srcAvailable < qty) {
            throw new BranchAccessError(
              400,
              `الكمية المتوفرة للصنف (${item.product_name}) في المستودع المرسل غير كافية: المتاح ${srcAvailable}`
            );
          }

          const nextSrc = srcAvailable - qty;
          db.prepare("UPDATE warehouse_stocks SET stock = ? WHERE warehouse_id = ? AND product_id = ?").run(
            nextSrc,
            tr.from_warehouse_id,
            item.product_id
          );

          const dstRow = db
            .prepare("SELECT * FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?")
            .get(tr.to_warehouse_id, item.product_id) as any;
          const prevDst = Number(dstRow?.stock || 0);
          const nextDst = prevDst + qty;
          if (dstRow) {
            db.prepare("UPDATE warehouse_stocks SET stock = ? WHERE warehouse_id = ? AND product_id = ?").run(
              nextDst,
              tr.to_warehouse_id,
              item.product_id
            );
          } else {
            db.prepare("INSERT INTO warehouse_stocks (warehouse_id, product_id, stock) VALUES (?, ?, ?)").run(
              tr.to_warehouse_id,
              item.product_id,
              nextDst
            );
          }

          db.prepare(`
            INSERT INTO stock_movements (product_id, type, quantity, previous_stock, new_stock, reason, reference_id, user_id, user_name, branch_id)
            VALUES (?, 'out', ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            item.product_id,
            qty,
            srcAvailable,
            nextSrc,
            `تحويل مخزني صادر إلى فرع #${tr.to_branch_id}`,
            tr.transfer_number,
            user.id,
            user.name,
            tr.from_branch_id
          );

          db.prepare(`
            INSERT INTO stock_movements (product_id, type, quantity, previous_stock, new_stock, reason, reference_id, user_id, user_name, branch_id)
            VALUES (?, 'in', ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            item.product_id,
            qty,
            prevDst,
            nextDst,
            `استلام تحويل مخزني من فرع #${tr.from_branch_id}`,
            tr.transfer_number,
            user.id,
            user.name,
            tr.to_branch_id
          );
        }

        db.prepare(
          `UPDATE branch_inventory_transfers
           SET status = 'completed', receiving_notes = ?, received_by_name = ?, received_at = datetime('now', 'localtime'),
               updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        ).run(receiving_notes ?? null, user.name, transferId);
      }

      const updated = db
        .prepare(
          `SELECT t.*, fb.name as from_branch_name, tb.name as to_branch_name, fw.name as from_warehouse_name, tw.name as to_warehouse_name
           FROM branch_inventory_transfers t
           LEFT JOIN branches fb ON fb.id = t.from_branch_id
           LEFT JOIN branches tb ON tb.id = t.to_branch_id
           LEFT JOIN warehouses fw ON fw.id = t.from_warehouse_id
           LEFT JOIN warehouses tw ON tw.id = t.to_warehouse_id
           WHERE t.id = ?`
        )
        .get(transferId) as any;
      updated.items = db.prepare("SELECT * FROM branch_inventory_transfer_items WHERE transfer_id = ?").all(transferId);
      return updated;
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحديث حالة تحويل مخزني (${result.transfer_number}): ${action}`,
      actionType: action === "approve" ? "approve" : "transfer",
      entityType: "branch_inventory_transfers",
      entityId: transferId,
      branchId: Number(result.to_branch_id || 1),
      module: "transfers",
      details: `الحالة الجديدة: ${result.status}`,
    });

    res.json(result);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 4. BRANCHES CRUD & ATOMIC CREATION WITH BRANCH MANAGER LOGIN ACCOUNT
// ---------------------------------------------------------------------------
router.get("/branches", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;

  try {
    const countCheck = db.prepare("SELECT COUNT(*) as c FROM branches").get() as { c: number };
    if (!countCheck || countCheck.c === 0) {
      db.prepare("INSERT INTO branches (name, address, phone, active) VALUES (?, ?, ?, ?)").run("المكتب الرئيسي - المركز الرئيسي (صنعاء / الرياض)", "المركز الرئيسي", "+967 1 200300", 1);
      db.prepare("INSERT INTO branches (name, address, phone, active) VALUES (?, ?, ?, ?)").run("فرع عدن - شارع تسعين", "فرع عدن", "+967 2 300400", 1);
      db.prepare("INSERT INTO branches (name, address, phone, active) VALUES (?, ?, ?, ?)").run("فرع الرياض - حي الملز", "فرع الرياض", "+966 11 400500", 1);
    }
    const allowed = resolveReadableBranchFilter(user, req.query.branch_id);
    const list = getBranchesEnrichedList(db, allowed);
    res.json(list);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.post("/branches", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;

  try {
    const body = req.body || {};
    const name = String(body.name || "").trim();
    if (!name) {
      res.status(400).json({ error: "اسم الفرع مطلوب" });
      return;
    }

    const code = body.code ? String(body.code).trim().toUpperCase() : null;
    if (code) {
      const dupCode = db
        .prepare("SELECT id FROM branches WHERE UPPER(TRIM(code)) = UPPER(TRIM(?))")
        .get(code);
      if (dupCode) {
        res.status(409).json({ error: `رمز الفرع (${code}) مستخدم مسبقاً` });
        return;
      }
    }

    const branchType = body.branch_type === "main" ? "main" : "sub";
    const parentBranchId =
      branchType === "main"
        ? null
        : body.parent_branch_id
          ? Number(body.parent_branch_id)
          : 1;

    if (parentBranchId !== null) {
      const parentExists = db.prepare("SELECT id FROM branches WHERE id = ?").get(parentBranchId);
      if (!parentExists) {
        res.status(400).json({ error: "الفرع الرئيسي المرتبط غير موجود" });
        return;
      }
    }

    const createManagerAccount = Boolean(
      body.create_manager_account || (body.manager_username && body.manager_password)
    );
    const mgrUsername = String(body.manager_username || "").trim();
    const mgrPassword = String(body.manager_password || "");
    const mgrPasswordConfirm = body.manager_password_confirm;

    if (createManagerAccount) {
      if (!mgrUsername) {
        res.status(400).json({ error: "اسم المستخدم لمدير الفرع مطلوب عند إنشاء حساب الدخول" });
        return;
      }
      const pwdCheck = validateStrongPassword(mgrPassword);
      if (!pwdCheck.valid) {
        res.status(400).json({ error: pwdCheck.error });
        return;
      }
      if (mgrPasswordConfirm !== undefined && mgrPassword !== String(mgrPasswordConfirm)) {
        res.status(400).json({ error: "كلمة المرور وتأكيد كلمة المرور غير متطابقين" });
        return;
      }
      const dupLocalUser = db
        .prepare("SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))")
        .get(mgrUsername);
      if (dupLocalUser) {
        res.status(409).json({ error: `اسم المستخدم (${mgrUsername}) مستخدم مسبقاً` });
        return;
      }
      if (!isLocalDesktopMode()) {
        const dupMaster = masterDb
          .prepare("SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))")
          .get(mgrUsername);
        if (dupMaster) {
          res.status(409).json({ error: `اسم المستخدم (${mgrUsername}) مستخدم مسبقاً في النظام السحابي` });
          return;
        }
      }
    }

    const tenantId = Number((user as any).tenant_id || 1);

    const createdResult = db.transaction(() => {
      const isActive = body.active === undefined ? 1 : body.active ? 1 : 0;
      const docPrefix = body.doc_prefix
        ? String(body.doc_prefix).trim().toUpperCase()
        : code || null;

      const insBranch = db.prepare(`
        INSERT INTO branches (
          name, code, branch_number, branch_type, parent_branch_id, active, created_at, operation_start_date,
          phone, secondary_phone, email, address, city, country, geo_location, lat, long,
          manager_name, manager_phone, manager_email, manager_title, admin_notes,
          base_currency, allow_extra_currencies, default_safe_id, default_warehouse_id, default_cost_center_id,
          doc_prefix, tax_id, tax_rate, tax_enabled, revenue_account_id, expense_account_id, cash_account_id,
          fiscal_year_start, fiscal_year_end
        ) VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now', 'localtime')), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        name,
        code,
        body.branch_number ?? null,
        branchType,
        parentBranchId,
        isActive,
        body.created_at ?? null,
        body.operation_start_date ?? new Date().toISOString().slice(0, 10),
        body.phone ?? null,
        body.secondary_phone ?? null,
        body.email ?? null,
        body.address ?? null,
        body.city ?? null,
        body.country ?? "اليمن",
        body.geo_location ?? null,
        body.lat ?? null,
        body.long ?? null,
        body.manager_name ?? null,
        body.manager_phone ?? null,
        body.manager_email ?? null,
        body.manager_title ?? "مدير فرع",
        body.admin_notes ?? null,
        body.base_currency ?? "SAR",
        body.allow_extra_currencies === false ? 0 : 1,
        body.default_safe_id ? Number(body.default_safe_id) : null,
        body.default_warehouse_id ? Number(body.default_warehouse_id) : null,
        body.default_cost_center_id ? Number(body.default_cost_center_id) : null,
        docPrefix,
        body.tax_id ?? null,
        body.tax_rate !== undefined && body.tax_rate !== "" ? Number(body.tax_rate) : 15,
        body.tax_enabled === false ? 0 : 1,
        body.revenue_account_id ? Number(body.revenue_account_id) : null,
        body.expense_account_id ? Number(body.expense_account_id) : null,
        body.cash_account_id ? Number(body.cash_account_id) : null,
        body.fiscal_year_start ?? `${new Date().getFullYear()}-01-01`,
        body.fiscal_year_end ?? `${new Date().getFullYear()}-12-31`
      );

      const newBranchId = Number(insBranch.lastInsertRowid);
      const effectiveCode = code || `BR-${String(newBranchId).padStart(2, "0")}`;
      const effectiveNumber = body.branch_number || `BR-${String(newBranchId).padStart(3, "0")}`;
      const effectivePrefix = docPrefix || effectiveCode;

      db.prepare("UPDATE branches SET code = COALESCE(code, ?), branch_number = ?, doc_prefix = ? WHERE id = ?").run(
        effectiveCode,
        effectiveNumber,
        effectivePrefix,
        newBranchId
      );

      // Auto-create default Safe / Warehouse / Cost Center if requested or unset
      let defaultSafeId = body.default_safe_id ? Number(body.default_safe_id) : null;
      if (!defaultSafeId && body.create_default_safe !== false) {
        const sRes = db
          .prepare("INSERT INTO safes (name, balance, currency, branch_id, active) VALUES (?, 0, ?, ?, 1)")
          .run(`صندوق ${name}`, body.base_currency ?? "SAR", newBranchId);
        defaultSafeId = Number(sRes.lastInsertRowid);
      }

      let defaultWarehouseId = body.default_warehouse_id ? Number(body.default_warehouse_id) : null;
      if (!defaultWarehouseId && body.create_default_warehouse !== false) {
        const wRes = db
          .prepare("INSERT INTO warehouses (branch_id, name, location, active) VALUES (?, ?, ?, 1)")
          .run(newBranchId, `مستودع ${name}`, body.city || body.address || name);
        defaultWarehouseId = Number(wRes.lastInsertRowid);
      }

      let defaultCostCenterId = body.default_cost_center_id ? Number(body.default_cost_center_id) : null;
      if (!defaultCostCenterId && body.create_default_cost_center !== false) {
        const ccCode = `CC-B${newBranchId}-${Date.now().toString().slice(-3)}`;
        const cRes = db
          .prepare("INSERT INTO cost_centers (code, name, branch_id, notes, active) VALUES (?, ?, ?, ?, 1)")
          .run(ccCode, `مركز تكلفة - ${name}`, newBranchId, `تم الإنشاء تلقائياً مع الفرع`);
        defaultCostCenterId = Number(cRes.lastInsertRowid);
      }

      db.prepare(
        "UPDATE branches SET default_safe_id = ?, default_warehouse_id = ?, default_cost_center_id = ? WHERE id = ?"
      ).run(defaultSafeId, defaultWarehouseId, defaultCostCenterId, newBranchId);

      // Seed independent document numbering configs for this branch
      seedBranchDocumentNumberingConfig(db, newBranchId, effectivePrefix);

      // Create manager login account atomically inside the same transaction
      let createdManagerUser: any = null;
      if (createManagerAccount) {
        const passHash = hashPassword(mgrPassword);
        const mgrFullName = String(body.manager_name || mgrUsername).trim();
        const mgrActive = body.manager_active === false ? 0 : 1;
        const mustChange = body.manager_must_change_password !== false ? 1 : 0;
        const mgrAllowedModules = Array.isArray(body.manager_allowed_modules) && body.manager_allowed_modules.length > 0
          ? JSON.stringify(body.manager_allowed_modules)
          : null;

        const uRes = db.prepare(`
          INSERT INTO users (
            username, password_hash, name, role, active, can_discount,
            email, phone, branch_id, default_branch_id, status, full_name,
            allowed_modules, must_change_password, can_access_all_branches,
            perm_approve, perm_export, perm_audit,
            perm_create_invoice, perm_edit_invoice, perm_cancel_invoice, perm_return, perm_view_prices, perm_view_profits,
            perm_edit_stock, perm_stocktake, perm_edit_entries, perm_close_periods, perm_view_salaries
          ) VALUES (?, ?, ?, 'branch_manager', ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1)
        `).run(
          mgrUsername,
          passHash,
          mgrFullName,
          mgrActive,
          body.manager_account_email || body.manager_email || body.email || null,
          body.manager_account_phone || body.manager_phone || body.phone || null,
          newBranchId,
          newBranchId,
          mgrActive ? "نشط" : "معطل",
          mgrFullName,
          mgrAllowedModules,
          mustChange
        );

        const managerUserId = Number(uRes.lastInsertRowid);
        db.prepare("UPDATE branches SET manager_user_id = ?, manager_name = COALESCE(NULLIF(TRIM(manager_name), ''), ?) WHERE id = ?").run(
          managerUserId,
          mgrFullName,
          newBranchId
        );

        if (!isLocalDesktopMode() && tenantId > 1) {
          masterDb.prepare(`
            INSERT INTO users (
              username, password_hash, name, role, active, can_discount, tenant_id,
              email, phone, status, full_name, allowed_modules, branch_id, default_branch_id,
              must_change_password, can_access_all_branches, perm_approve, perm_export, perm_audit
            ) VALUES (?, ?, ?, 'branch_manager', ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1, 1)
          `).run(
            mgrUsername,
            passHash,
            mgrFullName,
            mgrActive,
            tenantId,
            body.manager_account_email || body.manager_email || body.email || null,
            body.manager_account_phone || body.manager_phone || body.phone || null,
            mgrActive ? "نشط" : "معطل",
            mgrFullName,
            mgrAllowedModules,
            1,
            newBranchId,
            mustChange
          );
          checkpointDatabase(masterDb);
        }

        createdManagerUser = {
          id: managerUserId,
          username: mgrUsername,
          name: mgrFullName,
          role: "branch_manager",
          active: Boolean(mgrActive),
          must_change_password: Boolean(mustChange),
        };
      } else if (body.manager_user_id) {
        const existingMgr = db.prepare("SELECT id, name FROM users WHERE id = ?").get(Number(body.manager_user_id)) as any;
        if (existingMgr) {
          db.prepare("UPDATE branches SET manager_user_id = ?, manager_name = COALESCE(manager_name, ?) WHERE id = ?").run(
            existingMgr.id,
            existingMgr.name,
            newBranchId
          );
        }
      }

      const finalBranch = getBranchesEnrichedList(db, [newBranchId])[0];
      return { branch: finalBranch, manager_account: createdManagerUser };
    })();

    checkpointDatabase(db);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إضافة فرع جديد: ${name} (${createdResult.branch.code})`,
      actionType: "create",
      entityType: "branches",
      entityId: createdResult.branch.id,
      branchId: createdResult.branch.id,
      module: "branches",
      newData: {
        name,
        code: createdResult.branch.code,
        branch_type: branchType,
        has_manager_account: Boolean(createdResult.manager_account),
      },
      details: `تم إنشاء الفرع بنجاح${createdResult.manager_account ? ` مع حساب مدير الفرع (${createdResult.manager_account.username})` : ""}`,
    });

    const branchConnectCode = encryptBranchCode({
      type: "branch_connect",
      branch_id: createdResult.branch.id,
      branch_name: createdResult.branch.name,
      branch_code: createdResult.branch.code,
      city: createdResult.branch.city || "",
      manager_username: createdResult.manager_account?.username || mgrUsername || "",
      manager_password: mgrPassword || "",
      tenant_id: tenantId,
      created_at: new Date().toISOString(),
      nonce: crypto.randomBytes(6).toString("hex"),
    });

    const branchActivationCode = encryptLicenseToken({
      hwid: `BRANCH-${createdResult.branch.id}-${createdResult.branch.code}`,
      client: createdResult.branch.name,
      exp: "2027-12-31",
      limit: 1,
      type: "desktop",
      ver: "1.1.0",
      notes: `كود تفعيل فرع: ${createdResult.branch.name} (${createdResult.branch.code})`
    });

    res.status(201).json({
      ...createdResult.branch,
      manager_account: createdResult.manager_account,
      branch_connect_code: branchConnectCode,
      activation_code: branchActivationCode
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.get("/branches/:id/connect-code", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;
  try {
    const branchId = Number(req.params.id);
    const { branch, dbConn } = findBranchAcrossDatabases(branchId);
    if (!branch) {
      res.status(404).json({ error: "الفرع غير موجود" });
      return;
    }
    const mgrUser =
      (branch.manager_user_id
        ? (dbConn.prepare("SELECT id, username, name FROM users WHERE id = ?").get(branch.manager_user_id) as any)
        : null) ||
      (dbConn.prepare("SELECT id, username, name FROM users WHERE COALESCE(branch_id, default_branch_id, 1) = ? AND LOWER(TRIM(role)) = 'branch_manager' ORDER BY id ASC LIMIT 1").get(branchId) as any) ||
      (dbConn.prepare("SELECT id, username, name FROM users WHERE COALESCE(branch_id, default_branch_id, 1) = ? AND LOWER(TRIM(role)) != 'developer' ORDER BY id ASC LIMIT 1").get(branchId) as any);

    const tenantId = Number((user as any).tenant_id || branch.tenant_id || 1);
    const code = encryptBranchCode({
      type: "branch_connect",
      branch_id: branch.id,
      branch_name: branch.name,
      branch_code: branch.code,
      city: branch.city || "",
      manager_username: mgrUser?.username || "",
      manager_password: "",
      tenant_id: tenantId,
      created_at: new Date().toISOString(),
      nonce: crypto.randomBytes(6).toString("hex"),
    });

    res.json({
      branch_id: branch.id,
      branch_name: branch.name,
      branch_code: branch.code,
      manager_username: mgrUser?.username || null,
      branch_connect_code: code,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});


router.put("/branches/:id", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;

  try {
    const branchId = Number(req.params.id);
    const { branch: existing, dbConn } = findBranchAcrossDatabases(branchId);
    if (!existing) {
      res.status(404).json({ error: "الفرع غير موجود" });
      return;
    }

    const body = req.body || {};
    const nextCode = body.code !== undefined ? (body.code ? String(body.code).trim().toUpperCase() : null) : existing.code;
    if (nextCode) {
      const dupCode = dbConn
        .prepare("SELECT id FROM branches WHERE UPPER(TRIM(code)) = UPPER(TRIM(?)) AND id != ?")
        .get(nextCode, branchId);
      if (dupCode) {
        res.status(409).json({ error: `رمز الفرع (${nextCode}) مستخدم لفرع آخر` });
        return;
      }
    }

    const nextActive = body.active !== undefined ? (body.active ? 1 : 0) : Number(existing.active);
    const nextType = body.branch_type !== undefined ? (body.branch_type === "main" ? "main" : "sub") : existing.branch_type;

    if (nextActive === 0 && (branchId === 1 || existing.branch_type === "main")) {
      const otherActiveMains = (
        dbConn.prepare("SELECT COUNT(*) as c FROM branches WHERE branch_type = 'main' AND active = 1 AND id != ?").get(branchId) as any
      )?.c || 0;
      if (otherActiveMains === 0) {
        res.status(400).json({ error: "لا يمكن تعطيل الفرع الرئيسي الوحيد النشط في النظام" });
        return;
      }
    }

    dbConn.prepare(`
      UPDATE branches SET
        name = ?, code = ?, branch_number = ?, branch_type = ?, parent_branch_id = ?, active = ?,
        operation_start_date = ?, phone = ?, secondary_phone = ?, email = ?, address = ?, city = ?, country = ?,
        geo_location = ?, lat = ?, long = ?,
        manager_user_id = ?, manager_name = ?, manager_phone = ?, manager_email = ?, manager_title = ?, admin_notes = ?,
        base_currency = ?, allow_extra_currencies = ?, default_safe_id = ?, default_warehouse_id = ?, default_cost_center_id = ?,
        doc_prefix = ?, tax_id = ?, tax_rate = ?, tax_enabled = ?,
        revenue_account_id = ?, expense_account_id = ?, cash_account_id = ?,
        fiscal_year_start = ?, fiscal_year_end = ?
      WHERE id = ?
    `).run(
      body.name ?? existing.name,
      nextCode,
      body.branch_number !== undefined ? body.branch_number : existing.branch_number,
      nextType,
      nextType === "main" ? null : (body.parent_branch_id !== undefined ? (body.parent_branch_id ? Number(body.parent_branch_id) : 1) : existing.parent_branch_id),
      nextActive,
      body.operation_start_date !== undefined ? body.operation_start_date : existing.operation_start_date,
      body.phone !== undefined ? body.phone : existing.phone,
      body.secondary_phone !== undefined ? body.secondary_phone : existing.secondary_phone,
      body.email !== undefined ? body.email : existing.email,
      body.address !== undefined ? body.address : existing.address,
      body.city !== undefined ? body.city : existing.city,
      body.country !== undefined ? body.country : existing.country,
      body.geo_location !== undefined ? body.geo_location : existing.geo_location,
      body.lat !== undefined ? body.lat : existing.lat,
      body.long !== undefined ? body.long : existing.long,
      body.manager_user_id !== undefined ? (body.manager_user_id ? Number(body.manager_user_id) : null) : existing.manager_user_id,
      body.manager_name !== undefined ? body.manager_name : existing.manager_name,
      body.manager_phone !== undefined ? body.manager_phone : existing.manager_phone,
      body.manager_email !== undefined ? body.manager_email : existing.manager_email,
      body.manager_title !== undefined ? body.manager_title : existing.manager_title,
      body.admin_notes !== undefined ? body.admin_notes : existing.admin_notes,
      body.base_currency !== undefined ? body.base_currency : existing.base_currency,
      body.allow_extra_currencies !== undefined ? (body.allow_extra_currencies ? 1 : 0) : existing.allow_extra_currencies,
      body.default_safe_id !== undefined ? (body.default_safe_id ? Number(body.default_safe_id) : null) : existing.default_safe_id,
      body.default_warehouse_id !== undefined ? (body.default_warehouse_id ? Number(body.default_warehouse_id) : null) : existing.default_warehouse_id,
      body.default_cost_center_id !== undefined ? (body.default_cost_center_id ? Number(body.default_cost_center_id) : null) : existing.default_cost_center_id,
      body.doc_prefix !== undefined ? (body.doc_prefix ? String(body.doc_prefix).trim().toUpperCase() : null) : existing.doc_prefix,
      body.tax_id !== undefined ? body.tax_id : existing.tax_id,
      body.tax_rate !== undefined && body.tax_rate !== "" ? Number(body.tax_rate) : existing.tax_rate,
      body.tax_enabled !== undefined ? (body.tax_enabled ? 1 : 0) : existing.tax_enabled,
      body.revenue_account_id !== undefined ? (body.revenue_account_id ? Number(body.revenue_account_id) : null) : existing.revenue_account_id,
      body.expense_account_id !== undefined ? (body.expense_account_id ? Number(body.expense_account_id) : null) : existing.expense_account_id,
      body.cash_account_id !== undefined ? (body.cash_account_id ? Number(body.cash_account_id) : null) : existing.cash_account_id,
      body.fiscal_year_start !== undefined ? body.fiscal_year_start : existing.fiscal_year_start,
      body.fiscal_year_end !== undefined ? body.fiscal_year_end : existing.fiscal_year_end,
      branchId
    );

    if (nextActive === 0) {
      revokeAllUsersOfBranch(Number((user as any).tenant_id || 1), branchId);
    }

    checkpointDatabase(dbConn);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تعديل بيانات الفرع: ${body.name ?? existing.name}`,
      actionType: "update",
      entityType: "branches",
      entityId: branchId,
      branchId,
      module: "branches",
      oldData: { name: existing.name, code: existing.code, active: existing.active },
      newData: { name: body.name ?? existing.name, code: nextCode, active: nextActive },
      details: `تم تحديث بيانات الفرع رقم ${branchId}`,
    });

    const updated = getBranchesEnrichedList(dbConn, [branchId])[0] || existing;
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.patch("/branches/:id/status", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;

  try {
    const branchId = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as any;
    if (!existing) {
      res.status(404).json({ error: "الفرع غير موجود" });
      return;
    }

    const nextActive = req.body.active !== undefined ? (req.body.active ? 1 : 0) : (existing.active ? 0 : 1);
    if (nextActive === 0 && (branchId === 1 || existing.branch_type === "main")) {
      const otherMains = (
        db.prepare("SELECT COUNT(*) as c FROM branches WHERE branch_type = 'main' AND active = 1 AND id != ?").get(branchId) as any
      )?.c || 0;
      if (otherMains === 0) {
        res.status(400).json({ error: "لا يمكن تعطيل الفرع الرئيسي الأساسي الوحيد" });
        return;
      }
    }

    db.prepare("UPDATE branches SET active = ?, archived_at = CASE WHEN ? = 0 THEN datetime('now', 'localtime') ELSE NULL END WHERE id = ?").run(
      nextActive,
      nextActive,
      branchId
    );

    if (nextActive === 0) {
      revokeAllUsersOfBranch(Number((user as any).tenant_id || 1), branchId);
    }

    checkpointDatabase(db);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `${nextActive ? "تفعيل" : "تعطيل"} الفرع: ${existing.name}`,
      actionType: "update",
      entityType: "branches",
      entityId: branchId,
      branchId,
      module: "branches",
      details: nextActive ? "تم إعادة تفعيل الفرع" : "تم تعطيل الفرع وإيقاف جلسات مستخدميه",
    });

    res.json(getBranchesEnrichedList(db, [branchId])[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/branches/:id", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;

  try {
    const branchId = Number(req.params.id);
    if (branchId === 1) {
      res.status(400).json({ error: "لا يمكن حذف الفرع الرئيسي الأساسي للنظام" });
      return;
    }
    const existing = db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as any;
    if (!existing) {
      res.status(404).json({ error: "الفرع غير موجود" });
      return;
    }

    const checks: Array<[string, string, string?]> = [
      ["travel_bookings", "حجوزات وتذاكر"],
      ["travel_visas", "تأشيرات"],
      ["travel_hotels", "حجوزات فنادق"],
      ["travel_invoices", "فواتير سياحية"],
      ["website_online_bookings", "حجوزات الموقع الإلكتروني"],
      ["website_inquiries", "استفسارات الموقع الإلكتروني"],
      ["orders", "فواتير مبيعات POS"],
      ["expenses", "مصروفات"],
      ["vouchers", "سندات"],
      ["journal_entries", "قيود محاسبية"],
      ["cash_shifts", "مناوبات نقدية"],
      ["safes", "صناديق وخزائن"],
      ["warehouses", "مستودعات"],
      ["customers", "عملاء"],
      ["suppliers", "موردين"],
      ["hr_employees", "موظفين"],
      ["users", "مستخدمين"],
      ["inventory_movements", "حركات مخزون"],
      ["branch_stock_movements", "حركات مخزون الفروع"],
      ["branch_inventory_transfers", "تحويلات مخزنية", "from_branch_id = ? OR to_branch_id = ?"],
    ];

    for (const [table, label, customWhere] of checks) {
      try {
        const sql = customWhere
          ? `SELECT COUNT(*) as c FROM ${table} WHERE ${customWhere}`
          : `SELECT COUNT(*) as c FROM ${table} WHERE branch_id = ?`;
        const params = customWhere ? [branchId, branchId] : [branchId];
        const c = (db.prepare(sql).get(...params) as any)?.c || 0;
        if (c > 0) {
          res.status(409).json({
            error: `لا يمكن حذف هذا الفرع لوجود (${c}) سجل مرتبط به في وحدة ${label}. يُنصح بتعطيل الفرع بدلاً من الحذف للحفاظ على سلامة السجلات.`,
          });
          return;
        }
      } catch {}
    }

    const safeTxCount = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM safe_transactions WHERE safe_id IN (SELECT id FROM safes WHERE branch_id = ?) OR (SELECT COALESCE(SUM(ABS(balance)), 0) FROM safes WHERE branch_id = ?) > 0"
        )
        .get(branchId, branchId) as any
    )?.c || 0;
    if (safeTxCount > 0) {
      res.status(400).json({
        error: "لا يمكن حذف الفرع لوجود حركات أو أرصدة في صناديقه. يرجى تعطيله بدلاً من الحذف.",
      });
      return;
    }

    db.transaction(() => {
      db.prepare("DELETE FROM document_numbering_config WHERE branch_id = ?").run(branchId);
      db.prepare("DELETE FROM cost_centers WHERE branch_id = ?").run(branchId);
      db.prepare("DELETE FROM safes WHERE branch_id = ?").run(branchId);
      db.prepare("DELETE FROM warehouses WHERE branch_id = ?").run(branchId);
      db.prepare("DELETE FROM branches WHERE id = ?").run(branchId);
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `حذف فرع فارغ: ${existing.name}`,
      actionType: "delete",
      entityType: "branches",
      entityId: branchId,
      branchId: 1,
      module: "branches",
      details: `تم حذف الفرع #${branchId} (${existing.name}) لخلوه من أي سجلات مالية أو تشغيلية`,
    });

    res.status(204).send();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 5. BRANCH MANAGER LOGIN ACCOUNT MANAGEMENT & PASSWORD RESET
// ---------------------------------------------------------------------------
router.post("/branches/:id/manager-account", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;

  try {
    const branchId = Number(req.params.id);
    const branch = db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as any;
    if (!branch) {
      res.status(404).json({ error: "الفرع غير موجود" });
      return;
    }

    const {
      username,
      password,
      confirm_password,
      name,
      email,
      phone,
      active = true,
      must_change_password = true,
      allowed_modules,
    } = req.body;

    const cleanUsername = String(username || "").trim();
    if (!cleanUsername) {
      res.status(400).json({ error: "اسم المستخدم مطلوب" });
      return;
    }

    const pwdCheck = validateStrongPassword(password);
    if (!pwdCheck.valid) {
      res.status(400).json({ error: pwdCheck.error });
      return;
    }
    if (confirm_password !== undefined && String(password) !== String(confirm_password)) {
      res.status(400).json({ error: "كلمة المرور وتأكيدها غير متطابقين" });
      return;
    }

    const dupLocal = db
      .prepare("SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))")
      .get(cleanUsername);
    if (dupLocal) {
      res.status(409).json({ error: `اسم المستخدم (${cleanUsername}) مستخدم مسبقاً` });
      return;
    }
    if (!isLocalDesktopMode()) {
      const dupMaster = masterDb
        .prepare("SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))")
        .get(cleanUsername);
      if (dupMaster) {
        res.status(409).json({ error: `اسم المستخدم (${cleanUsername}) مستخدم مسبقاً في النظام السحابي` });
        return;
      }
    }

    const tenantId = Number((user as any).tenant_id || 1);
    const fullName = String(name || branch.manager_name || cleanUsername).trim();
    const passHash = hashPassword(String(password));
    const modulesJson = Array.isArray(allowed_modules) && allowed_modules.length > 0 ? JSON.stringify(allowed_modules) : null;
    const isAct = active ? 1 : 0;
    const mustChange = must_change_password ? 1 : 0;

    const newUserId = db.transaction(() => {
      const r = db.prepare(`
        INSERT INTO users (
          username, password_hash, name, role, active, can_discount,
          email, phone, branch_id, default_branch_id, status, full_name,
          allowed_modules, must_change_password, can_access_all_branches,
          perm_approve, perm_export, perm_audit,
          perm_create_invoice, perm_edit_invoice, perm_cancel_invoice, perm_return, perm_view_prices, perm_view_profits,
          perm_edit_stock, perm_stocktake, perm_edit_entries, perm_close_periods, perm_view_salaries
        ) VALUES (?, ?, ?, 'branch_manager', ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1)
      `).run(
        cleanUsername,
        passHash,
        fullName,
        isAct,
        email ?? branch.manager_email ?? branch.email ?? null,
        phone ?? branch.manager_phone ?? branch.phone ?? null,
        branchId,
        branchId,
        isAct ? "نشط" : "معطل",
        fullName,
        modulesJson,
        mustChange
      );

      const uid = Number(r.lastInsertRowid);
      db.prepare("UPDATE branches SET manager_user_id = ?, manager_name = ? WHERE id = ?").run(uid, fullName, branchId);

      if (!isLocalDesktopMode() && tenantId > 1) {
        masterDb.prepare(`
          INSERT INTO users (
            username, password_hash, name, role, active, can_discount, tenant_id,
            email, phone, status, full_name, allowed_modules, branch_id, default_branch_id,
            must_change_password, can_access_all_branches, perm_approve, perm_export, perm_audit
          ) VALUES (?, ?, ?, 'branch_manager', ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1, 1)
        `).run(
          cleanUsername,
          passHash,
          fullName,
          isAct,
          tenantId,
          email ?? branch.manager_email ?? null,
          phone ?? branch.manager_phone ?? null,
          isAct ? "نشط" : "معطل",
          fullName,
          modulesJson,
          1,
          branchId,
          mustChange
        );
        checkpointDatabase(masterDb);
      }

      return uid;
    })();

    checkpointDatabase(db);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إنشاء حساب مدير فرع: ${fullName} (${cleanUsername})`,
      actionType: "create",
      entityType: "users",
      entityId: newUserId,
      branchId,
      module: "branches",
      details: `ربط حساب مدير الفرع #${branchId} (${branch.name})`,
    });

    res.status(201).json({
      ok: true,
      manager_user_id: newUserId,
      username: cleanUsername,
      name: fullName,
      role: "branch_manager",
      branch_id: branchId,
      active: Boolean(isAct),
      must_change_password: Boolean(mustChange),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/branches/:id/reset-manager-password", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;

  try {
    const branchId = Number(req.params.id);
    const branch = db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as any;
    if (!branch) {
      res.status(404).json({ error: "الفرع غير موجود" });
      return;
    }

    const { new_password, confirm_password, must_change_password = true, user_id } = req.body;
    const pwdCheck = validateStrongPassword(new_password);
    if (!pwdCheck.valid) {
      res.status(400).json({ error: pwdCheck.error });
      return;
    }
    if (confirm_password !== undefined && String(new_password) !== String(confirm_password)) {
      res.status(400).json({ error: "كلمة المرور وتأكيدها غير متطابقين" });
      return;
    }

    const targetMgrId = user_id ? Number(user_id) : branch.manager_user_id;
    let mgrUser: any = null;
    if (targetMgrId) {
      mgrUser = db.prepare("SELECT * FROM users WHERE id = ? AND COALESCE(branch_id, 1) = ?").get(targetMgrId, branchId);
    }
    if (!mgrUser) {
      mgrUser = db
        .prepare("SELECT * FROM users WHERE COALESCE(branch_id, 1) = ? AND LOWER(TRIM(role)) = 'branch_manager' ORDER BY id ASC LIMIT 1")
        .get(branchId);
    }

    if (!mgrUser) {
      res.status(404).json({ error: "لا يوجد حساب مدير مرتبط بهذا الفرع حالياً. يرجى إنشاء حساب مدير فرع أولاً." });
      return;
    }

    const passHash = hashPassword(String(new_password));
    const mustChange = must_change_password ? 1 : 0;
    const tenantId = Number((user as any).tenant_id || 1);

    db.prepare(
      "UPDATE users SET password_hash = ?, must_change_password = ?, failed_login_attempts = 0, locked_until = NULL WHERE id = ?"
    ).run(passHash, mustChange, mgrUser.id);

    if (!isLocalDesktopMode() && tenantId > 1) {
      masterDb
        .prepare(
          "UPDATE users SET password_hash = ?, must_change_password = ?, failed_login_attempts = 0, locked_until = NULL WHERE LOWER(TRIM(username)) = LOWER(TRIM(?)) AND tenant_id = ?"
        )
        .run(passHash, mustChange, mgrUser.username, tenantId);
      checkpointDatabase(masterDb);
    }
    checkpointDatabase(db);

    revokeUserSessions(tenantId, mgrUser.username);

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إعادة تعيين كلمة مرور مدير الفرع (${mgrUser.username})`,
      actionType: "security",
      entityType: "users",
      entityId: mgrUser.id,
      branchId,
      module: "branches",
      details: `تم تغيير كلمة المرور وإلغاء جميع الجلسات النشطة لمدير الفرع (${branch.name})`,
    });

    res.json({
      ok: true,
      message: "تم إعادة تعيين كلمة مرور مدير الفرع بنجاح وإنهاء الجلسات النشطة السابقة.",
      username: mgrUser.username,
      must_change_password: Boolean(mustChange),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 6. 14-SECTION COMPREHENSIVE BRANCH DETAILS VIEW
// ---------------------------------------------------------------------------
router.get("/branches/:id/details", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;

  try {
    const branchId = Number(req.params.id);
    if (!Number.isInteger(branchId) || branchId <= 0) {
      res.status(400).json({ error: "معرّف الفرع غير صالح" });
      return;
    }

    assertRecordBranchAccess(user, branchId);
    const branchRow = getBranchesEnrichedList(db, [branchId])[0];
    if (!branchRow) {
      res.status(404).json({ error: "الفرع غير موجود" });
      return;
    }

    const { date_from, date_to } = req.query as Record<string, string>;
    const summary = computeSingleBranchSummary(db, branchRow, {
      dateFrom: date_from,
      dateTo: date_to,
      operationType: "all",
    });

    const managerAccount = branchRow.manager_user_id
      ? db
          .prepare(
            "SELECT id, username, name, role, active, email, phone, COALESCE(must_change_password, 0) as must_change_password, status FROM users WHERE id = ?"
          )
          .get(branchRow.manager_user_id)
      : null;

    const users = db
      .prepare(
        `SELECT id, username, name, role, active, email, phone, status, COALESCE(must_change_password, 0) as must_change_password
         FROM users
         WHERE COALESCE(branch_id, default_branch_id, 1) = ? AND LOWER(TRIM(role)) != 'developer'
         ORDER BY name`
      )
      .all(branchId);

    const employees = db
      .prepare(
        `SELECT e.*, d.name as department_name
         FROM hr_employees e
         LEFT JOIN hr_departments d ON d.id = e.department_id
         WHERE COALESCE(e.branch_id, 1) = ?
         ORDER BY e.name`
      )
      .all(branchId);

    const bookings = db
      .prepare(
        `SELECT b.*, c.name as customer_name, p.name_ar as passenger_name
         FROM travel_bookings b
         LEFT JOIN customers c ON c.id = b.customer_id
         LEFT JOIN travel_passengers p ON p.id = b.passenger_id
         WHERE COALESCE(b.branch_id, 1) = ?
         ORDER BY b.id DESC LIMIT 50`
      )
      .all(branchId);

    const flightTickets = db
      .prepare(
        `SELECT b.*, c.name as customer_name, p.name_ar as passenger_name
         FROM travel_bookings b
         LEFT JOIN customers c ON c.id = b.customer_id
         LEFT JOIN travel_passengers p ON p.id = b.passenger_id
         WHERE COALESCE(b.branch_id, 1) = ? AND LOWER(COALESCE(b.service_type, 'flight')) = 'flight'
         ORDER BY b.id DESC LIMIT 50`
      )
      .all(branchId);

    const visas = db
      .prepare(
        `SELECT v.*, c.name as customer_name, p.name_ar as passenger_name
         FROM travel_visas v
         LEFT JOIN customers c ON c.id = v.customer_id
         LEFT JOIN travel_passengers p ON p.id = v.passenger_id
         WHERE COALESCE(v.branch_id, 1) = ?
         ORDER BY v.id DESC LIMIT 50`
      )
      .all(branchId);

    const hotels = db
      .prepare(
        `SELECT h.*, c.name as customer_name
         FROM travel_hotels h
         LEFT JOIN customers c ON c.id = h.customer_id
         WHERE COALESCE(h.branch_id, 1) = ?
         ORDER BY h.id DESC LIMIT 50`
      )
      .all(branchId);

    const invoices = db
      .prepare(
        `SELECT * FROM travel_invoices WHERE COALESCE(branch_id, 1) = ? ORDER BY id DESC LIMIT 50`
      )
      .all(branchId);

    const posOrders = db
      .prepare(
        `SELECT o.*, c.name as customer_name, u.name as cashier_name
         FROM orders o
         LEFT JOIN customers c ON c.id = o.customer_id
         LEFT JOIN users u ON u.id = o.user_id
         WHERE COALESCE(o.branch_id, 1) = ?
         ORDER BY o.id DESC LIMIT 50`
      )
      .all(branchId);

    const expenses = db
      .prepare(
        `SELECT e.*, u.name as user_name
         FROM expenses e
         LEFT JOIN users u ON u.id = e.user_id
         WHERE COALESCE(e.branch_id, 1) = ?
         ORDER BY e.id DESC LIMIT 50`
      )
      .all(branchId);

    const commissions = db
      .prepare(
        `SELECT * FROM travel_commissions WHERE COALESCE(branch_id, 1) = ? ORDER BY id DESC LIMIT 50`
      )
      .all(branchId);

    const safes = db
      .prepare("SELECT * FROM safes WHERE COALESCE(branch_id, 1) = ? ORDER BY id ASC")
      .all(branchId) as any[];

    const safeTransactions = db
      .prepare(
        `SELECT st.*
         FROM safe_transactions st
         JOIN safes s ON s.id = st.safe_id
         WHERE COALESCE(s.branch_id, 1) = ?
         ORDER BY st.id DESC LIMIT 50`
      )
      .all(branchId);

    const shifts = db
      .prepare(
        `SELECT cs.*, s.name as safe_name
         FROM cash_shifts cs
         LEFT JOIN safes s ON s.id = cs.safe_id
         WHERE COALESCE(cs.branch_id, 1) = ?
         ORDER BY cs.id DESC LIMIT 30`
      )
      .all(branchId);

    const warehouses = db
      .prepare("SELECT * FROM warehouses WHERE COALESCE(branch_id, 1) = ? ORDER BY id ASC")
      .all(branchId) as any[];

    const warehouseStocks = db
      .prepare(
        `SELECT ws.*, w.name as warehouse_name, p.name as product_name, p.number as product_number,
                COALESCE(p.cost, p.price, 0) as unit_cost,
                (ws.stock * COALESCE(p.cost, p.price, 0)) as stock_value
         FROM warehouse_stocks ws
         JOIN warehouses w ON w.id = ws.warehouse_id
         JOIN products p ON p.id = ws.product_id
         WHERE COALESCE(w.branch_id, 1) = ?
         ORDER BY stock_value DESC LIMIT 100`
      )
      .all(branchId);

    const stockMovements = db
      .prepare(
        `SELECT sm.*, p.name as product_name
         FROM stock_movements sm
         LEFT JOIN products p ON p.id = sm.product_id
         WHERE COALESCE(sm.branch_id, 1) = ?
         ORDER BY sm.id DESC LIMIT 50`
      )
      .all(branchId);

    const journalEntries = db
      .prepare(
        `SELECT je.*,
                (SELECT COALESCE(SUM(l.debit), 0) FROM journal_entry_lines l WHERE l.journal_entry_id = je.id) as total_debit,
                (SELECT COALESCE(SUM(l.credit), 0) FROM journal_entry_lines l WHERE l.journal_entry_id = je.id) as total_credit
         FROM journal_entries je
         WHERE COALESCE(je.branch_id, 1) = ?
         ORDER BY je.id DESC LIMIT 50`
      )
      .all(branchId);

    const auditLogs = db
      .prepare(
        `SELECT * FROM audit_logs
         WHERE COALESCE(branch_id, 1) = ?
           AND (user_name NOT IN ('المطور', 'developer') OR user_name IS NULL)
         ORDER BY created_at DESC, id DESC LIMIT 100`
      )
      .all(branchId);

    const numberingConfigs = db
      .prepare("SELECT * FROM document_numbering_config WHERE branch_id = ? ORDER BY doc_type")
      .all(branchId);

    res.json({
      summary,
      basic_info: branchRow,
      manager_info: {
        manager_user_id: branchRow.manager_user_id,
        manager_name: branchRow.manager_name,
        manager_phone: branchRow.manager_phone,
        manager_email: branchRow.manager_email,
        manager_title: branchRow.manager_title,
        admin_notes: branchRow.admin_notes,
        account: managerAccount,
      },
      users_and_employees: { users, employees },
      sales_and_bookings: { bookings, pos_orders: posOrders },
      flight_tickets: flightTickets,
      visas,
      hotels,
      invoices,
      revenues_and_expenses: {
        expenses,
        collected_revenues: summary.collected_revenues,
        expenses_total: summary.expenses_total,
      },
      profits_and_commissions: {
        net_profit: summary.net_profit,
        commissions_total: summary.commissions_total,
        commissions,
      },
      safes_and_transactions: { safes, transactions: safeTransactions },
      cash_shifts: shifts,
      warehouses_and_inventory: { warehouses, stocks: warehouseStocks, movements: stockMovements },
      accounting_entries: journalEntries,
      audit_logs: auditLogs,
      document_numbering: numberingConfigs,
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 7. PER-BRANCH DOCUMENT NUMBERING CONFIG & PREVIEW/NEXT
// ---------------------------------------------------------------------------
router.get("/branches/:id/numbering", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;
  try {
    const branchId = Number(req.params.id);
    assertRecordBranchAccess(user, branchId);
    const branch = db.prepare("SELECT id, code, doc_prefix FROM branches WHERE id = ?").get(branchId) as any;
    if (!branch) {
      res.status(404).json({ error: "الفرع غير موجود" });
      return;
    }
    seedBranchDocumentNumberingConfig(db, branchId, branch.doc_prefix || branch.code);
    const rows = db
      .prepare("SELECT * FROM document_numbering_config WHERE branch_id = ? ORDER BY doc_type")
      .all(branchId);
    res.json(rows);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.put("/branches/:id/numbering", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;
  try {
    const branchId = Number(req.params.id);
    const { configs } = req.body as { configs: any[] };
    if (!Array.isArray(configs)) {
      res.status(400).json({ error: "بيانات الترقيم غير صالحة" });
      return;
    }

    db.transaction(() => {
      const stmt = db.prepare(`
        INSERT INTO document_numbering_config (branch_id, doc_type, prefix, use_year, seq_length, current_seq, suffix)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(branch_id, doc_type) DO UPDATE SET
          prefix = excluded.prefix,
          use_year = excluded.use_year,
          seq_length = excluded.seq_length,
          current_seq = excluded.current_seq,
          suffix = excluded.suffix
      `);
      for (const c of configs) {
        if (!c.doc_type || !c.prefix) continue;
        stmt.run(
          branchId,
          String(c.doc_type).trim(),
          String(c.prefix).trim().toUpperCase(),
          c.use_year ? 1 : 0,
          Math.max(3, Math.min(8, Number(c.seq_length || 5))),
          Math.max(1, Number(c.current_seq || 1)),
          String(c.suffix || "").trim()
        );
      }
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحديث إعدادات الترقيم المستقل للفرع #${branchId}`,
      actionType: "update",
      entityType: "document_numbering_config",
      entityId: branchId,
      branchId,
      module: "branches",
    });

    const rows = db
      .prepare("SELECT * FROM document_numbering_config WHERE branch_id = ? ORDER BY doc_type")
      .all(branchId);
    res.json(rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/branches/:id/numbering/next", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;
  try {
    const branchId = Number(req.params.id);
    assertRecordBranchAccess(user, branchId);
    const docType = String(req.body?.doc_type || "invoice").trim();
    const fallback = String(req.body?.fallback_prefix || docType.slice(0, 3).toUpperCase());
    const generated = generateBranchDocumentNumberAtomic(db, branchId, docType, fallback);
    res.json(generated);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.get("/branches/:id/audit-logs", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;
  try {
    const branchId = Number(req.params.id);
    if (!isSuperAdminUser(user) && !isBranchManagerUser(user) && !user.perm_audit) {
      res.status(403).json({ error: "غير مصرح بالوصول إلى سجل تدقيق الفرع" });
      return;
    }
    assertRecordBranchAccess(user, branchId);
    const logs = db
      .prepare(
        `SELECT a.*, b.name as branch_name
         FROM audit_logs a
         LEFT JOIN branches b ON b.id = COALESCE(a.branch_id, 1)
         WHERE COALESCE(a.branch_id, 1) = ?
           AND (a.user_name NOT IN ('المطور', 'developer') OR a.user_name IS NULL)
         ORDER BY a.created_at DESC, a.id DESC LIMIT 200`
      )
      .all(branchId);
    res.json(logs);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 8. WAREHOUSES (Branch-scoped)
// ---------------------------------------------------------------------------
router.get("/warehouses", (req, res) => {
  const user = requireAuthenticated(req, res);
  if (!user) return;

  try {
    const allowed = resolveReadableBranchFilter(user, req.query.branch_id);
    let sql = `
      SELECT w.*, b.name as branch_name, b.code as branch_code,
             COALESCE((SELECT COUNT(*) FROM warehouse_stocks ws WHERE ws.warehouse_id = w.id AND ws.stock > 0), 0) as items_count
      FROM warehouses w
      LEFT JOIN branches b ON b.id = COALESCE(w.branch_id, 1)
      WHERE 1=1
    `;
    const params: any[] = [];
    const bw = buildBranchWhereClause("w.branch_id", allowed);
    sql += bw.sql;
    params.push(...bw.params);
    sql += ` ORDER BY w.name`;
    const warehouses = db.prepare(sql).all(...params);
    res.json(warehouses);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.post("/warehouses", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;

  try {
    const { branch_id, name, location } = req.body;
    if (!name) {
      res.status(400).json({ error: "اسم المستودع مطلوب" });
      return;
    }
    const targetBranch = resolveWritableBranchId(db, user, branch_id ?? 1);
    const r = db
      .prepare("INSERT INTO warehouses (branch_id, name, location, active) VALUES (?,?,?,1)")
      .run(targetBranch, name, location ?? null);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إضافة مستودع: ${name}`,
      actionType: "create",
      entityType: "warehouses",
      entityId: Number(r.lastInsertRowid),
      branchId: targetBranch,
      module: "inventory",
    });
    res.status(201).json({ id: Number(r.lastInsertRowid), branch_id: targetBranch, name, location, active: 1 });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.delete("/warehouses/:id", (req, res) => {
  const user = requireSuperAdmin(req, res);
  if (!user) return;

  try {
    const whId = Number(req.params.id);
    const wh = db.prepare("SELECT * FROM warehouses WHERE id = ?").get(whId) as any;
    if (!wh) {
      res.status(404).json({ error: "المستودع غير موجود" });
      return;
    }
    const stockCount = (
      db.prepare("SELECT COUNT(*) as c FROM warehouse_stocks WHERE warehouse_id = ? AND stock > 0").get(whId) as any
    )?.c || 0;
    if (stockCount > 0) {
      res.status(409).json({ error: "لا يمكن حذف مستودع يحتوي على أرصدة مخزنية. يرجى نقل المخزون أولاً." });
      return;
    }

    const whChecks: Array<[string, string, string?]> = [
      ["inventory_movements", "حركات مخزون"],
      ["branch_stock_movements", "حركات مخزون الفروع"],
      ["branch_inventory_transfers", "تحويلات مخزنية", "from_warehouse_id = ? OR to_warehouse_id = ?"],
    ];
    for (const [table, label, customWhere] of whChecks) {
      try {
        const sql = customWhere
          ? `SELECT COUNT(*) as c FROM ${table} WHERE ${customWhere}`
          : `SELECT COUNT(*) as c FROM ${table} WHERE warehouse_id = ?`;
        const params = customWhere ? [whId, whId] : [whId];
        const c = (db.prepare(sql).get(...params) as any)?.c || 0;
        if (c > 0) {
          res.status(409).json({
            error: `لا يمكن حذف المستودع لارتباطه بسجلات (${label}) تاريخية.`,
          });
          return;
        }
      } catch {}
    }
    db.prepare("DELETE FROM warehouses WHERE id = ?").run(whId);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `حذف مستودع: ${wh.name}`,
      actionType: "delete",
      entityType: "warehouses",
      entityId: whId,
      branchId: Number(wh.branch_id || 1),
      module: "inventory",
    });
    res.status(204).send();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
