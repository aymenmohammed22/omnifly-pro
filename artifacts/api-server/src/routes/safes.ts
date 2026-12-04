import { Router } from "express";
import { db, logAudit, createDoubleEntryJournal, recordSafeTransaction } from "../lib/sqlite";
import { getAuthUser } from "./auth";
import {
  buildBranchWhereClause,
  canUserAccessSafe,
  getAuthorizedBranchIds,
  getAuthorizedSafeIds,
  handleBranchAccessError,
  hasGranularPermission,
  isBranchManagerUser,
  isSafeRestrictedUser,
  isSuperAdminUser,
  requireGranularPermission,
  resolveReadableBranchFilter,
  resolveWritableBranchId,
} from "../lib/branch-access";

const router = Router();

function requireAuth(req: any, res: any): any {
  const user = getAuthUser(req);
  if (!user) {
    res.status(401).json({ error: "غير مصرح، يرجى تسجيل الدخول" });
    return null;
  }
  return user;
}

function canViewAnySafeReport(user: any, safe?: any): boolean {
  if (!user) return false;
  if (isSuperAdminUser(user) || isBranchManagerUser(user)) return true;
  if (safe && canUserAccessSafe(user, safe) && isSafeRestrictedUser(user)) {
    // Restricted cashier/keeper can ALWAYS view & print reports for their own assigned safe
    return hasGranularPermission(user, "perm_accounting_safes") || hasGranularPermission(user, "perm_accounting_reports") || Number(safe.cashier_id) === Number(user.id) || Number(user.assigned_safe_id) === Number(safe.id);
  }
  return hasGranularPermission(user, "perm_accounting_safes") || hasGranularPermission(user, "perm_accounting_reports");
}

function classifySafeMovement(operationType: string, rawAmount: number, statement?: string): { inflow: number; outflow: number; label: string } {
  const op = String(operationType || "").toLowerCase().trim();
  const absAmt = Math.abs(Number(rawAmount || 0));
  if (op === "open" || op === "opening") {
    return { inflow: absAmt, outflow: 0, label: "رصيد افتتاحي / فتح صندوق" };
  }
  if (op === "receipt" || op === "deposit" || op === "sale" || op === "transfer_in" || op === "voucher_receipt") {
    const labelMap: Record<string, string> = {
      receipt: "قبض نقدي",
      deposit: "إيداع تغذية",
      sale: "مبيعات نقدية",
      transfer_in: "تحويل وارد للخزينة",
      voucher_receipt: "سند قبض",
    };
    return { inflow: absAmt, outflow: 0, label: labelMap[op] || "وارد نقدي" };
  }
  if (op === "expense" || op === "withdrawal" || op === "payment" || op === "return" || op === "refund" || op === "transfer_out" || op === "voucher_payment") {
    const labelMap: Record<string, string> = {
      expense: "مصروف نقدي",
      withdrawal: "سحب نقدي",
      payment: "سند صرف",
      return: "مرتجع مبيعات نقدي",
      refund: "استرداد نقدي",
      transfer_out: "تحويل صادر من الخزينة",
      voucher_payment: "سند صرف",
    };
    return { inflow: 0, outflow: absAmt, label: labelMap[op] || "صادر نقدي" };
  }
  if (op === "transfer") {
    const stmt = String(statement || "");
    if (stmt.includes("وارد") || stmt.includes("إلى صندوق") || stmt.includes("استلام")) {
      return { inflow: absAmt, outflow: 0, label: "تحويل وارد" };
    }
    return { inflow: 0, outflow: absAmt, label: "تحويل صادر" };
  }
  if (op === "adjustment" || op === "reconcile" || op === "closing_diff") {
    const stmt = String(statement || "");
    if (rawAmount < 0 || stmt.includes("عجز") || stmt.includes("نقص") || stmt.includes("تخفيض")) {
      return { inflow: 0, outflow: absAmt, label: "تسوية جرد (عجز)" };
    }
    return { inflow: absAmt, outflow: 0, label: "تسوية جرد (زيادة)" };
  }
  if (rawAmount < 0) return { inflow: 0, outflow: absAmt, label: op || "صادر" };
  return { inflow: absAmt, outflow: 0, label: op || "وارد" };
}

function buildSafeReportPayload(safeId: number, query: any) {
  const safe = db
    .prepare(`
      SELECT s.*, u.name as assigned_cashier_name, u.username as assigned_cashier_username,
             b.name as branch_name, b.code as branch_code
      FROM safes s
      LEFT JOIN users u ON u.id = s.cashier_id
      LEFT JOIN branches b ON b.id = COALESCE(s.branch_id, 1)
      WHERE s.id = ?
    `)
    .get(safeId) as any;

  if (!safe) return null;

  const startDate = String(query?.startDate || "").trim();
  const endDate = String(query?.endDate || "").trim();
  const opFilter = String(query?.operationType || "all").trim().toLowerCase();
  const search = String(query?.search || "").trim().toLowerCase();

  // 1. Real logged safe transactions
  const loggedRows = db
    .prepare("SELECT * FROM safe_transactions WHERE safe_id = ? ORDER BY date ASC, id ASC")
    .all(safeId) as any[];

  const seenRefs = new Set<string>();
  const combined: Array<{
    uid: string;
    transaction_number: string;
    date: string;
    operation_type: string;
    operation_label: string;
    statement: string;
    reference_number: string;
    user_name: string;
    currency: string;
    inflow: number;
    outflow: number;
    source: string;
    sort_ts: number;
  }> = [];

  for (const r of loggedRows) {
    const refKey = String(r.reference_number || "").trim();
    if (refKey) seenRefs.add(refKey);
    const { inflow, outflow, label } = classifySafeMovement(r.operation_type, Number(r.amount || 0), r.statement);
    const dateStr = String(r.date || r.created_at || "").slice(0, 19);
    combined.push({
      uid: `st-${r.id}`,
      transaction_number: r.transaction_number || `TRX-${r.id}`,
      date: dateStr,
      operation_type: String(r.operation_type || "other"),
      operation_label: label,
      statement: r.statement || "حركة خزينة",
      reference_number: refKey || r.transaction_number || "—",
      user_name: r.user_name || "النظام",
      currency: r.currency || safe.currency || "ريال",
      inflow,
      outflow,
      source: "safe_transactions",
      sort_ts: Date.parse(dateStr.replace(" ", "T")) || Number(r.id || 0),
    });
  }

  // 2. Backfill any real historical vouchers tied to this safe_id not yet logged in safe_transactions
  try {
    const vouchers = db
      .prepare("SELECT * FROM vouchers WHERE safe_id = ? ORDER BY created_at ASC, id ASC")
      .all(safeId) as any[];
    for (const v of vouchers) {
      const ref1 = `VCH-${v.id}`;
      const ref2 = String(v.voucher_number || "").trim();
      if (seenRefs.has(ref1) || (ref2 && seenRefs.has(ref2))) continue;
      const isReceipt = String(v.type).toLowerCase() === "receipt";
      const amt = Math.abs(Number(v.amount || 0));
      const dateStr = String(v.created_at || "").slice(0, 19);
      combined.push({
        uid: `vch-${v.id}`,
        transaction_number: isReceipt ? `RC-${v.voucher_number || v.id}` : `PV-${v.voucher_number || v.id}`,
        date: dateStr,
        operation_type: isReceipt ? "receipt" : "payment",
        operation_label: isReceipt ? "سند قبض" : "سند صرف",
        statement: `${isReceipt ? "سند قبض" : "سند صرف"} #${v.voucher_number || v.id} - ${v.party_name || v.received_from || ""}${v.notes ? ` (${v.notes})` : ""}`,
        reference_number: ref2 || ref1,
        user_name: "النظام المحاسبي",
        currency: v.currency || safe.currency || "ريال",
        inflow: isReceipt ? amt : 0,
        outflow: isReceipt ? 0 : amt,
        source: "vouchers",
        sort_ts: Date.parse(dateStr.replace(" ", "T")) || Number(v.id || 0),
      });
    }
  } catch {}

  // 3. Real historical inter-account transfers tied to this safe
  try {
    const iTransfers = db
      .prepare(`
        SELECT * FROM inter_account_transfers
        WHERE (from_type = 'safe' AND from_id = ?) OR (to_type = 'safe' AND to_id = ?)
        ORDER BY transfer_date ASC, id ASC
      `)
      .all(safeId, safeId) as any[];
    for (const tr of iTransfers) {
      const refNum = String(tr.transfer_number || `TRF-${tr.id}`).trim();
      if (seenRefs.has(refNum) || seenRefs.has(`${refNum}-IN`) || seenRefs.has(`${refNum}-OUT`)) continue;
      const isOutgoing = tr.from_type === "safe" && Number(tr.from_id) === Number(safeId);
      const amt = Math.abs(Number(tr.amount || 0));
      const dateStr = String(tr.transfer_date || tr.created_at || "").slice(0, 19);
      combined.push({
        uid: `itrf-${tr.id}-${isOutgoing ? "out" : "in"}`,
        transaction_number: refNum,
        date: dateStr,
        operation_type: isOutgoing ? "transfer_out" : "transfer_in",
        operation_label: isOutgoing ? "تحويل صادر" : "تحويل وارد",
        statement: isOutgoing
          ? `تحويل مالي صادر من [${safe.name}] إلى [${tr.to_name}]${tr.notes ? ` - ${tr.notes}` : ""}`
          : `تحويل مالي وارد إلى [${safe.name}] من [${tr.from_name}]${tr.notes ? ` - ${tr.notes}` : ""}`,
        reference_number: refNum,
        user_name: tr.created_by || "النظام",
        currency: safe.currency || "ريال",
        inflow: isOutgoing ? 0 : amt,
        outflow: isOutgoing ? amt : 0,
        source: "inter_account_transfers",
        sort_ts: Date.parse(dateStr.replace(" ", "T")) || Number(tr.id || 0),
      });
    }
  } catch {}

  // 4. Real historical cash expenses tied to this safe
  try {
    const exps = db
      .prepare("SELECT * FROM expenses WHERE safe_id = ? ORDER BY created_at ASC, id ASC")
      .all(safeId) as any[];
    for (const ex of exps) {
      const refNum = `EXP-${ex.id}`;
      if (seenRefs.has(refNum) || (ex.voucher_number && seenRefs.has(String(ex.voucher_number)))) continue;
      const amt = Math.abs(Number(ex.amount || 0));
      const dateStr = String(ex.expense_date || ex.created_at || "").slice(0, 19);
      combined.push({
        uid: `exp-${ex.id}`,
        transaction_number: refNum,
        date: dateStr,
        operation_type: "expense",
        operation_label: "مصروف تشغيلي",
        statement: `${ex.category || "مصروف"} - ${ex.description || ""}`,
        reference_number: ex.voucher_number || refNum,
        user_name: ex.user_name || "النظام",
        currency: ex.currency || safe.currency || "ريال",
        inflow: 0,
        outflow: amt,
        source: "expenses",
        sort_ts: Date.parse(dateStr.replace(" ", "T")) || Number(ex.id || 0),
      });
    }
  } catch {}

  // 5. Real historical cash orders tied to this safe
  try {
    const cashOrders = db
      .prepare("SELECT * FROM orders WHERE safe_id = ? AND COALESCE(status, 'completed') != 'cancelled' AND COALESCE(payment_method, 'cash') = 'cash' ORDER BY created_at ASC, id ASC")
      .all(safeId) as any[];
    for (const ord of cashOrders) {
      const refNum = String(ord.invoice_number || `ORD-${ord.id}`).trim();
      if (seenRefs.has(refNum)) continue;
      const amt = Math.abs(Number(ord.total || 0));
      const dateStr = String(ord.created_at || "").slice(0, 19);
      combined.push({
        uid: `ord-${ord.id}`,
        transaction_number: refNum,
        date: dateStr,
        operation_type: "sale",
        operation_label: "مبيعات نقدية",
        statement: `فاتورة مبيعات نقدية #${ord.invoice_number || ord.id}${ord.customer_name ? ` - ${ord.customer_name}` : ""}`,
        reference_number: refNum,
        user_name: ord.cashier_name || "الكاشير",
        currency: safe.currency || "ريال",
        inflow: amt,
        outflow: 0,
        source: "orders",
        sort_ts: Date.parse(dateStr.replace(" ", "T")) || Number(ord.id || 0),
      });
    }
  } catch {}

  // 6. Real historical cash returns tied to this safe
  try {
    const cashReturns = db
      .prepare("SELECT * FROM returns WHERE safe_id = ? AND COALESCE(status, 'approved') = 'approved' ORDER BY created_at ASC, id ASC")
      .all(safeId) as any[];
    for (const ret of cashReturns) {
      const refNum = String(ret.reference_number || `RET-${ret.id}`).trim();
      if (seenRefs.has(refNum)) continue;
      const amt = Math.abs(Number(ret.total_refund || ret.total || 0));
      const dateStr = String(ret.created_at || "").slice(0, 19);
      combined.push({
        uid: `ret-${ret.id}`,
        transaction_number: refNum,
        date: dateStr,
        operation_type: "return",
        operation_label: "مرتجع نقدي",
        statement: `مرتجع مبيعات نقدي #${ret.id}${ret.notes ? ` - ${ret.notes}` : ""}`,
        reference_number: refNum,
        user_name: "الكاشير",
        currency: ret.currency || safe.currency || "ريال",
        inflow: 0,
        outflow: amt,
        source: "returns",
        sort_ts: Date.parse(dateStr.replace(" ", "T")) || Number(ret.id || 0),
      });
    }
  } catch {}

  combined.sort((a, b) => {
    const dCmp = String(a.date).localeCompare(String(b.date));
    if (dCmp !== 0) return dCmp;
    return a.sort_ts - b.sort_ts;
  });

  // Compute opening balance before startDate and running balance per movement
  let prePeriodDelta = 0;
  const totalHistoricalInflow = combined.reduce((s, r) => s + r.inflow, 0);
  const totalHistoricalOutflow = combined.reduce((s, r) => s + r.outflow, 0);
  const hasExplicitOpeningRow = combined.some((r) => r.operation_type === "open" || r.operation_type === "opening");
  // If historical unlogged initial balance existed before logs, derive implicit base so closing balance reconciles accurately with book balance
  const loggedNet = totalHistoricalInflow - totalHistoricalOutflow;
  const currentBookBalance = Number(safe.balance || 0);
  const implicitBase = hasExplicitOpeningRow ? 0 : Math.round((currentBookBalance - loggedNet) * 100) / 100;

  let running = implicitBase;
  const periodRows: Array<any> = [];

  for (const row of combined) {
    const dOnly = row.date.slice(0, 10);
    if (startDate && dOnly < startDate) {
      prePeriodDelta += row.inflow - row.outflow;
      running = Math.round((running + row.inflow - row.outflow) * 100) / 100;
      continue;
    }
    if (endDate && dOnly > endDate) {
      continue;
    }
    running = Math.round((running + row.inflow - row.outflow) * 100) / 100;

    const matchesOp =
      opFilter === "all" ||
      row.operation_type === opFilter ||
      (opFilter === "inflow" && row.inflow > 0) ||
      (opFilter === "outflow" && row.outflow > 0) ||
      (opFilter === "transfer" && (row.operation_type === "transfer" || row.operation_type === "transfer_in" || row.operation_type === "transfer_out")) ||
      (opFilter === "receipt" && (row.operation_type === "receipt" || row.operation_type === "voucher_receipt")) ||
      (opFilter === "payment" && (row.operation_type === "payment" || row.operation_type === "voucher_payment" || row.operation_type === "expense"));

    const matchesSearch =
      !search ||
      row.statement.toLowerCase().includes(search) ||
      row.transaction_number.toLowerCase().includes(search) ||
      row.reference_number.toLowerCase().includes(search) ||
      row.user_name.toLowerCase().includes(search);

    if (matchesOp && matchesSearch) {
      periodRows.push({
        ...row,
        running_balance: running,
      });
    }
  }

  const openingBalance = Math.round((implicitBase + prePeriodDelta) * 100) / 100;
  const totalInflow = Math.round(periodRows.reduce((s, r) => s + r.inflow, 0) * 100) / 100;
  const totalOutflow = Math.round(periodRows.reduce((s, r) => s + r.outflow, 0) * 100) / 100;
  const netChange = Math.round((totalInflow - totalOutflow) * 100) / 100;
  const periodEndingBalance = Math.round((openingBalance + netChange) * 100) / 100;

  return {
    safe: {
      id: safe.id,
      name: safe.name,
      safe_type: safe.safe_type || (String(safe.name || "").includes("رئيسي") ? "main" : "cashier"),
      currency: safe.currency || "ريال",
      balance: currentBookBalance,
      opening_balance: Number(safe.opening_balance || 0),
      actual_balance: Number(safe.actual_balance || 0),
      difference: Number(safe.difference || 0),
      status: safe.status || "open",
      active: Boolean(safe.active),
      branch_id: Number(safe.branch_id || 1),
      branch_name: safe.branch_name || "الفرع الرئيسي",
      cashier_id: safe.cashier_id ? Number(safe.cashier_id) : null,
      assigned_cashier_name: safe.assigned_cashier_name || null,
      last_closing_date: safe.last_closing_date || null,
      reconciliation_reason: safe.reconciliation_reason || null,
      notes: safe.notes || null,
    },
    filters: { startDate, endDate, operationType: opFilter, search },
    summary: {
      opening_balance: openingBalance,
      total_inflow: totalInflow,
      total_outflow: totalOutflow,
      net_change: netChange,
      period_ending_balance: periodEndingBalance,
      book_balance: currentBookBalance,
      transactions_count: periodRows.length,
    },
    transactions: periodRows,
  };
}

// Get safes (strictly scoped by branch AND cashier/assigned-safe ownership)
router.get("/safes", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;

  try {
    const allowedBranches = resolveReadableBranchFilter(user, req.query.branch_id);
    const allowedSafeIds = getAuthorizedSafeIds(db, user);

    let sql = `
      SELECT s.*,
             u.name as assigned_cashier_name,
             u.username as assigned_cashier_username,
             b.name as branch_name,
             b.code as branch_code
      FROM safes s
      LEFT JOIN users u ON u.id = s.cashier_id
      LEFT JOIN branches b ON b.id = COALESCE(s.branch_id, 1)
      WHERE 1=1
    `;
    const params: any[] = [];

    const bClause = buildBranchWhereClause("COALESCE(s.branch_id, 1)", allowedBranches);
    sql += bClause.sql;
    params.push(...bClause.params);

    if (allowedSafeIds !== null) {
      if (allowedSafeIds.length === 0) {
        res.json([]);
        return;
      }
      const placeholders = allowedSafeIds.map(() => "?").join(", ");
      sql += ` AND s.id IN (${placeholders}) `;
      params.push(...allowedSafeIds);
    }

    sql += " ORDER BY CASE WHEN s.safe_type = 'main' OR s.name LIKE '%رئيسي%' THEN 0 ELSE 1 END, s.id DESC";
    const safes = db.prepare(sql).all(...params);
    res.json(safes);
  } catch (e: any) {
    if (handleBranchAccessError(res, e)) return;
    res.status(500).json({ error: e.message });
  }
});

// Summary report across all authorized safes for this user
router.get("/safes/summary-report", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!canViewAnySafeReport(user)) {
    res.status(403).json({ error: "ليس لديك صلاحية استعراض تقارير الصناديق" });
    return;
  }

  try {
    const allowedBranches = resolveReadableBranchFilter(user, req.query.branch_id);
    const allowedSafeIds = getAuthorizedSafeIds(db, user);

    let sql = `
      SELECT s.*, u.name as assigned_cashier_name, b.name as branch_name
      FROM safes s
      LEFT JOIN users u ON u.id = s.cashier_id
      LEFT JOIN branches b ON b.id = COALESCE(s.branch_id, 1)
      WHERE 1=1
    `;
    const params: any[] = [];
    const bClause = buildBranchWhereClause("COALESCE(s.branch_id, 1)", allowedBranches);
    sql += bClause.sql;
    params.push(...bClause.params);

    if (allowedSafeIds !== null) {
      if (allowedSafeIds.length === 0) {
        res.json({
          generated_at: new Date().toISOString(),
          filters: { startDate: req.query.startDate || "", endDate: req.query.endDate || "" },
          totals: { safes_count: 0, total_book_balance: 0, total_inflow: 0, total_outflow: 0, total_net: 0 },
          safes: [],
        });
        return;
      }
      const ph = allowedSafeIds.map(() => "?").join(", ");
      sql += ` AND s.id IN (${ph})`;
      params.push(...allowedSafeIds);
    }

    sql += " ORDER BY CASE WHEN s.safe_type = 'main' THEN 0 ELSE 1 END, s.id ASC";
    const rows = db.prepare(sql).all(...params) as any[];

    const items = rows.map((row) => {
      const rep = buildSafeReportPayload(Number(row.id), req.query);
      return {
        ...rep?.safe,
        summary: rep?.summary,
      };
    });

    const totals = {
      safes_count: items.length,
      total_book_balance: Math.round(items.reduce((s, x: any) => s + Number(x.balance || 0), 0) * 100) / 100,
      total_inflow: Math.round(items.reduce((s, x: any) => s + Number(x.summary?.total_inflow || 0), 0) * 100) / 100,
      total_outflow: Math.round(items.reduce((s, x: any) => s + Number(x.summary?.total_outflow || 0), 0) * 100) / 100,
      total_net: Math.round(items.reduce((s, x: any) => s + Number(x.summary?.net_change || 0), 0) * 100) / 100,
    };

    res.json({
      generated_at: new Date().toISOString(),
      filters: { startDate: req.query.startDate || "", endDate: req.query.endDate || "" },
      totals,
      safes: items,
    });
  } catch (e: any) {
    if (handleBranchAccessError(res, e)) return;
    res.status(500).json({ error: e.message });
  }
});

// Detailed ledger & financial report for a single safe (strictly ownership-checked)
router.get("/safes/:id/report", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;

  try {
    const safeId = Number(req.params.id);
    if (!Number.isInteger(safeId) || safeId <= 0) {
      res.status(400).json({ error: "معرّف الخزينة غير صالح" });
      return;
    }

    const safe = db.prepare("SELECT * FROM safes WHERE id = ?").get(safeId) as any;
    if (!safe) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }

    if (!canUserAccessSafe(user, safe)) {
      res.status(403).json({ error: "غير مصرح: لا يمكنك استعراض تقارير خزينة غير مخصصة لك" });
      return;
    }

    if (!canViewAnySafeReport(user, safe)) {
      res.status(403).json({ error: "ليس لديك صلاحية استعراض تقارير الصناديق" });
      return;
    }

    const report = buildSafeReportPayload(safeId, req.query);
    res.json(report);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Get safe transactions history (strictly safe-scoped)
router.get("/safes/transactions", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;

  try {
    const { safe_id, operation_type, limit } = req.query;
    const maxRows = Math.min(Math.max(Number(limit) || 500, 1), 5000);
    const allowedSafeIds = getAuthorizedSafeIds(db, user);
    const allowedBranches = getAuthorizedBranchIds(user);

    if (safe_id) {
      const targetSafe = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(safe_id)) as any;
      if (!targetSafe) {
        res.status(404).json({ error: "الصندوق غير موجود" });
        return;
      }
      if (!canUserAccessSafe(user, targetSafe)) {
        res.status(403).json({ error: "غير مصرح بالوصول إلى حركات خزينة غير مخصصة لك" });
        return;
      }
    }

    let query = `
      SELECT st.*
      FROM safe_transactions st
      JOIN safes s ON s.id = st.safe_id
      WHERE 1=1
    `;
    const params: any[] = [];

    const bClause = buildBranchWhereClause("COALESCE(s.branch_id, 1)", allowedBranches);
    query += bClause.sql;
    params.push(...bClause.params);

    if (allowedSafeIds !== null) {
      if (allowedSafeIds.length === 0) {
        res.json([]);
        return;
      }
      const ph = allowedSafeIds.map(() => "?").join(", ");
      query += ` AND st.safe_id IN (${ph})`;
      params.push(...allowedSafeIds);
    }

    if (safe_id) {
      query += " AND st.safe_id = ?";
      params.push(Number(safe_id));
    }
    if (operation_type) {
      query += " AND st.operation_type = ?";
      params.push(String(operation_type));
    }

    query += " ORDER BY st.id DESC LIMIT ?";
    params.push(maxRows);
    const transactions = db.prepare(query).all(...params);
    res.json(transactions);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Create new safe transaction (deposit/withdrawal/receipt/expense)
router.post("/safes/transactions", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_accounting_safes", "ليس لديك صلاحية تنفيذ حركات الصناديق والخزائن")) return;
  if (!requireGranularPermission(user, res, "perm_safes_operate", "ليس لديك صلاحية تنفيذ عمليات مالية على الصندوق، يرجى مراجعة المدير")) return;

  const { safe_id, operation_type, amount, currency, statement, reference_number } = req.body;
  if (!safe_id || !operation_type || !amount || Number(amount) <= 0 || !statement) {
    res.status(400).json({ error: "بيانات الحركة ناقصة (رقم الصندوق، نوع العملية، المبلغ، البيان)" });
    return;
  }
  if (["expense", "withdrawal"].includes(operation_type)) {
    if (!requireGranularPermission(user, res, "perm_accounting_payment", "ليس لديك صلاحية الصرف والسحب من الصناديق")) return;
  } else if (["receipt", "deposit"].includes(operation_type)) {
    if (!requireGranularPermission(user, res, "perm_accounting_receipt", "ليس لديك صلاحية القبض والإيداع في الصناديق")) return;
  }

  try {
    const safe = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(safe_id)) as any;
    if (!safe) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }
    if (!canUserAccessSafe(user, safe)) {
      res.status(403).json({ error: "غير مصرح بتنفيذ حركات على خزينة غير مخصصة لك" });
      return;
    }

    const val = Number(amount);
    if (["expense", "withdrawal", "transfer"].includes(operation_type) && Number(safe.balance || 0) < val) {
      res.status(400).json({ error: "رصيد الصندوق غير كافٍ لإجراء هذه العملية!" });
      return;
    }

    const runTx = db.transaction(() => {
      if (["receipt", "deposit"].includes(operation_type)) {
        db.prepare("UPDATE safes SET balance = balance + ? WHERE id = ?").run(val, safe.id);
      } else if (["expense", "withdrawal"].includes(operation_type)) {
        db.prepare("UPDATE safes SET balance = balance - ? WHERE id = ?").run(val, safe.id);
      }
      recordSafeTransaction({
        safe_id: safe.id,
        safe_name: safe.name,
        user_id: user.id,
        user_name: user.name,
        amount: val,
        currency: currency || safe.currency || "ريال",
        statement,
        reference_number,
        operation_type,
      });
    });
    runTx();

    logAudit(user.id, user.name, `عملية صندوق (${operation_type})`, `${statement} بمبلغ ${val} ${currency || safe.currency || "ريال"}`);
    res.status(201).json({ success: true, new_balance: db.prepare("SELECT balance FROM safes WHERE id = ?").get(safe.id) });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Add new safe (STRICTLY requires perm_safes_manage)
router.post("/safes", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_accounting_safes", "ليس لديك صلاحية الوصول للصناديق والخزائن")) return;
  if (!requireGranularPermission(user, res, "perm_safes_manage", "ليس لديك صلاحية إضافة أو إنشاء صناديق جديدة. يرجى مراجعة المدير")) return;

  const { name, balance, currency, notes, branch_id, cashier_id, safe_type, active } = req.body;
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: "اسم الصندوق مطلوب" });
    return;
  }

  try {
    const resolvedBranchId = resolveWritableBranchId(db, user, branch_id);
    const numericBalance = Number(balance ?? 0);
    if (isNaN(numericBalance) || numericBalance < 0) {
      res.status(400).json({ error: "الرصيد الافتتاحي غير صالح" });
      return;
    }
    const cleanSafeType = ["main", "cashier", "custody"].includes(String(safe_type))
      ? String(safe_type)
      : (String(name).includes("رئيسي") ? "main" : "cashier");
    const parsedCashierId = cashier_id && Number(cashier_id) > 0 ? Number(cashier_id) : null;
    if (parsedCashierId) {
      const cashierUser = db.prepare("SELECT id, branch_id, default_branch_id FROM users WHERE id = ?").get(parsedCashierId) as any;
      if (!cashierUser) {
        res.status(400).json({ error: "أمين الصندوق المحدد غير موجود" });
        return;
      }
    }

    const safeId = db.transaction(() => {
      const r = db.prepare(`
        INSERT INTO safes (name, balance, currency, notes, active, opening_balance, status, branch_id, cashier_id, safe_type)
        VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
      `).run(
        String(name).trim(),
        numericBalance,
        currency ?? "ريال",
        notes ?? null,
        active === false ? 0 : 1,
        numericBalance,
        resolvedBranchId,
        parsedCashierId,
        cleanSafeType
      );
      const id = Number(r.lastInsertRowid);

      if (parsedCashierId) {
        db.prepare("UPDATE users SET assigned_safe_id = ? WHERE id = ? AND (assigned_safe_id IS NULL OR assigned_safe_id = 0)").run(id, parsedCashierId);
      }

      if (numericBalance > 0) {
        recordSafeTransaction({
          safe_id: id,
          safe_name: String(name).trim(),
          user_id: user.id,
          user_name: user.name,
          amount: numericBalance,
          currency: currency ?? "ريال",
          statement: `إثبات الرصيد الافتتاحي عند إنشاء الخزينة: ${String(name).trim()}`,
          reference_number: `OPEN-${id}`,
          operation_type: "open",
        });
      }
      return id;
    })();

    if (numericBalance > 0) {
      try {
        createDoubleEntryJournal(
          new Date().toISOString().slice(0, 10),
          `إثبات رصيد افتتاحي للصندوق الجديد: ${String(name).trim()}`,
          "voucher",
          safeId,
          [
            { account_code: "11100", debit: numericBalance, credit: 0, description: `رصيد افتتاحي - صندوق ${String(name).trim()}` },
            { account_code: "31000", debit: 0, credit: numericBalance, description: `تمويل رأس المال التأسيسي` }
          ]
        );
      } catch (err: any) {
        console.error("Initial safe balance journal failed:", err.message);
      }
    }

    logAudit(user.id, user.name, "إضافة صندوق", `إضافة صندوق جديد: ${String(name).trim()} برصيد افتتاحي ${numericBalance}`);
    const created = db
      .prepare(`
        SELECT s.*, u.name as assigned_cashier_name, b.name as branch_name
        FROM safes s
        LEFT JOIN users u ON u.id = s.cashier_id
        LEFT JOIN branches b ON b.id = COALESCE(s.branch_id, 1)
        WHERE s.id = ?
      `)
      .get(safeId);
    res.status(201).json(created);
  } catch (e: any) {
    if (handleBranchAccessError(res, e)) return;
    res.status(500).json({ error: e.message });
  }
});

// Edit safe (STRICTLY requires perm_safes_manage)
router.put("/safes/:id", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_accounting_safes", "ليس لديك صلاحية الوصول للصناديق والخزائن")) return;
  if (!requireGranularPermission(user, res, "perm_safes_manage", "ليس لديك صلاحية تعديل بيانات الصناديق والخزائن")) return;

  const { name, balance, currency, notes, active, branch_id, cashier_id, safe_type } = req.body;
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: "اسم الصندوق مطلوب" });
    return;
  }

  try {
    const existing = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(req.params.id)) as any;
    if (!existing) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }

    if (!isSuperAdminUser(user)) {
      const allowed = getAuthorizedBranchIds(user) || [];
      if (!allowed.includes(Number(existing.branch_id || 1))) {
        res.status(403).json({ error: "غير مصرح بتعديل خزينة تابعة لفرع آخر" });
        return;
      }
    }

    const resolvedBranchId = branch_id !== undefined ? resolveWritableBranchId(db, user, branch_id) : Number(existing.branch_id || 1);
    const parsedCashierId = cashier_id !== undefined ? (cashier_id && Number(cashier_id) > 0 ? Number(cashier_id) : null) : existing.cashier_id;
    const cleanSafeType = safe_type && ["main", "cashier", "custody"].includes(String(safe_type))
      ? String(safe_type)
      : (existing.safe_type || (String(name).includes("رئيسي") ? "main" : "cashier"));
    // Preserve current balance on edit unless explicitly changed by admin with adjustment
    const nextBalance = balance !== undefined && balance !== "" ? Number(balance) : Number(existing.balance || 0);

    db.transaction(() => {
      db.prepare(`
        UPDATE safes
        SET name = ?, balance = ?, currency = ?, notes = ?, active = ?, branch_id = ?, cashier_id = ?, safe_type = ?
        WHERE id = ?
      `).run(
        String(name).trim(),
        nextBalance,
        currency ?? existing.currency ?? "ريال",
        notes ?? null,
        active !== undefined ? (active ? 1 : 0) : existing.active,
        resolvedBranchId,
        parsedCashierId,
        cleanSafeType,
        existing.id
      );

      if (Number(existing.cashier_id || 0) !== Number(parsedCashierId || 0)) {
        if (existing.cashier_id) {
          db.prepare("UPDATE users SET assigned_safe_id = NULL WHERE id = ? AND assigned_safe_id = ?").run(Number(existing.cashier_id), existing.id);
        }
        if (parsedCashierId) {
          db.prepare("UPDATE users SET assigned_safe_id = ? WHERE id = ?").run(existing.id, parsedCashierId);
        }
      }
    })();

    logAudit(user.id, user.name, "تعديل صندوق", `تعديل صندوق: ${String(name).trim()}`);
    const updated = db
      .prepare(`
        SELECT s.*, u.name as assigned_cashier_name, b.name as branch_name
        FROM safes s
        LEFT JOIN users u ON u.id = s.cashier_id
        LEFT JOIN branches b ON b.id = COALESCE(s.branch_id, 1)
        WHERE s.id = ?
      `)
      .get(existing.id);
    res.json(updated);
  } catch (e: any) {
    if (handleBranchAccessError(res, e)) return;
    res.status(500).json({ error: e.message });
  }
});

// Delete safe (STRICTLY requires perm_safes_manage + perm_edit_entries)
router.delete("/safes/:id", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_accounting_safes", "ليس لديك صلاحية الوصول للصناديق")) return;
  if (!requireGranularPermission(user, res, "perm_safes_manage", "ليس لديك صلاحية حذف الصناديق والخزائن")) return;
  if (!requireGranularPermission(user, res, "perm_edit_entries", "ليس لديك صلاحية حذف السجلات المالية")) return;

  try {
    const safe = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(req.params.id)) as any;
    if (!safe) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }

    if (!isSuperAdminUser(user)) {
      const allowed = getAuthorizedBranchIds(user) || [];
      if (!allowed.includes(Number(safe.branch_id || 1))) {
        res.status(403).json({ error: "غير مصرح بحذف خزينة تابعة لفرع آخر" });
        return;
      }
    }

    if (safe.name === "الصندوق الرئيسي" || safe.safe_type === "main") {
      res.status(400).json({ error: "لا يمكن حذف الصندوق الرئيسي للنظام" });
      return;
    }

    const txCount = (db.prepare("SELECT COUNT(*) as c FROM safe_transactions WHERE safe_id = ?").get(safe.id) as { c: number })?.c || 0;
    const vCount = (db.prepare("SELECT COUNT(*) as c FROM vouchers WHERE safe_id = ?").get(safe.id) as { c: number })?.c || 0;
    if (Math.abs(Number(safe.balance || 0)) > 0.01 || txCount > 0 || vCount > 0) {
      res.status(400).json({
        error: "لا يمكن حذف خزينة تحتوي على رصيد أو حركات مالية مسجلة. يمكنك تعطيل الخزينة بدلاً من الحذف للحفاظ على سلامة التدقيق.",
      });
      return;
    }

    db.transaction(() => {
      db.prepare("UPDATE users SET assigned_safe_id = NULL WHERE assigned_safe_id = ?").run(safe.id);
      db.prepare("DELETE FROM safes WHERE id = ?").run(safe.id);
    })();
    logAudit(user.id, user.name, "حذف صندوق", `حذف صندوق: ${safe.name}`);
    res.status(204).send();
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ─── SAFE FUND TRANSFER (تحويل نقدية بين الصناديق) ───
router.post("/safes/transfer", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_accounting_safes", "ليس لديك صلاحية التحويل بين الصناديق")) return;
  if (!requireGranularPermission(user, res, "perm_safes_operate", "ليس لديك صلاحية تنفيذ التحويلات النقدية على الصناديق")) return;

  const { source_safe_id, destination_safe_id, amount, notes } = req.body;
  const numAmount = Number(amount);
  if (!source_safe_id || !destination_safe_id || !numAmount || numAmount <= 0) {
    res.status(400).json({ error: "الرجاء توفير صندوق المصدر والمستهدف والمبلغ المراد تحويله" });
    return;
  }
  if (Number(source_safe_id) === Number(destination_safe_id)) {
    res.status(400).json({ error: "لا يمكن التحويل من وإلى نفس الخزينة" });
    return;
  }

  try {
    const src = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(source_safe_id)) as any;
    const dst = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(destination_safe_id)) as any;

    if (!src || !dst) {
      res.status(404).json({ error: "أحد الصناديق المحددة غير موجود" });
      return;
    }

    if (!canUserAccessSafe(user, src)) {
      res.status(403).json({ error: "غير مصرح بالتحويل من خزينة غير مخصصة لك" });
      return;
    }
    if (isSafeRestrictedUser(user) && !canUserAccessSafe(user, dst)) {
      res.status(403).json({ error: "غير مصرح بالتحويل إلى خزينة لا تملك صلاحية عليها" });
      return;
    }

    if (Number(src.balance || 0) < numAmount) {
      res.status(400).json({ error: `رصيد صندوق المصدر (${src.name}) لا يكفي للتحويل! الرصيد الحالي: ${src.balance}` });
      return;
    }

    const refNo = `TRF-${Date.now().toString().slice(-6)}`;

    db.transaction(() => {
      db.prepare("UPDATE safes SET balance = balance - ? WHERE id = ?").run(numAmount, src.id);
      db.prepare("UPDATE safes SET balance = balance + ? WHERE id = ?").run(numAmount, dst.id);

      recordSafeTransaction({
        safe_id: src.id,
        safe_name: src.name,
        user_id: user.id,
        user_name: user.name,
        amount: numAmount,
        currency: src.currency || "ريال",
        statement: `تحويل نقدي صادر إلى [${dst.name}]${notes ? ` - ${notes}` : ""}`,
        reference_number: `${refNo}-OUT`,
        operation_type: "transfer_out",
      });

      recordSafeTransaction({
        safe_id: dst.id,
        safe_name: dst.name,
        user_id: user.id,
        user_name: user.name,
        amount: numAmount,
        currency: dst.currency || "ريال",
        statement: `تحويل نقدي وارد من [${src.name}]${notes ? ` - ${notes}` : ""}`,
        reference_number: `${refNo}-IN`,
        operation_type: "transfer_in",
      });
    })();

    try {
      createDoubleEntryJournal(
        new Date().toISOString().slice(0, 10),
        `تحويل نقدية داخلي من صندوق [${src.name}] إلى صندوق [${dst.name}]`,
        "voucher",
        src.id,
        [
          { account_code: "11100", debit: numAmount, credit: 0, description: `استلام نقدية محولة إلى ${dst.name}` },
          { account_code: "11100", debit: 0, credit: numAmount, description: `تحويل نقدية صادرة من ${src.name}` }
        ]
      );
    } catch (journalErr: any) {
      console.error("Safe transfer journal failed:", journalErr.message);
    }

    logAudit(user.id, user.name, "تحويل نقدية", `تم تحويل مبلغ ${numAmount} من صندوق ${src.name} إلى صندوق ${dst.name}`);
    res.json({ success: true, amount: numAmount, source: src.name, destination: dst.name });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ─── DEPOSIT TO SAFE (إيداع نقدي) ───
router.post("/safes/:id/deposit", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_accounting_safes", "ليس لديك صلاحية إدارة الصناديق")) return;
  if (!requireGranularPermission(user, res, "perm_safes_operate", "ليس لديك صلاحية تنفيذ حركات إيداع بالصندوق، يرجى مراجعة المدير")) return;
  if (!requireGranularPermission(user, res, "perm_accounting_receipt", "ليس لديك صلاحية الإيداع والقبض النقدي")) return;

  const { amount, notes } = req.body;
  const numAmount = Number(amount);
  if (!numAmount || numAmount <= 0) {
    res.status(400).json({ error: "المبلغ مطلوب ويجب أن يكون أكبر من الصفر" });
    return;
  }

  try {
    const safe = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(req.params.id)) as any;
    if (!safe) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }
    if (!canUserAccessSafe(user, safe)) {
      res.status(403).json({ error: "غير مصرح بالإيداع في خزينة غير مخصصة لك" });
      return;
    }

    db.transaction(() => {
      db.prepare("UPDATE safes SET balance = balance + ? WHERE id = ?").run(numAmount, safe.id);
      recordSafeTransaction({
        safe_id: safe.id,
        safe_name: safe.name,
        user_id: user.id,
        user_name: user.name,
        amount: numAmount,
        currency: safe.currency || "ريال",
        statement: `إيداع نقدي مباشر: ${notes ? String(notes).trim() : "تغذية الخزينة"}`,
        reference_number: `DEP-${Date.now().toString().slice(-6)}`,
        operation_type: "deposit",
      });
    })();

    try {
      createDoubleEntryJournal(
        new Date().toISOString().slice(0, 10),
        `إيداع نقدي مباشر لصندوق [${safe.name}] — البيان: ${notes ?? "تغذية صندوق بطلب الإدارة"}`,
        "voucher",
        safe.id,
        [
          { account_code: "11100", debit: numAmount, credit: 0, description: `إيداع نقدي لصندوق ${safe.name}` },
          { account_code: "31000", debit: 0, credit: numAmount, description: `تمويل نقدية إضافية - رأس مال` }
        ]
      );
    } catch (jeErr: any) {
      console.error("Deposit journal failed:", jeErr.message);
    }

    logAudit(user.id, user.name, "إيداع صندوق", `إيداع مبلغ ${numAmount} لصندوق ${safe.name}`);
    res.json({ success: true, new_balance: Number(safe.balance || 0) + numAmount });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ─── WITHDRAW FROM SAFE (سحب نقدي مباشر) ───
router.post("/safes/:id/withdraw", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_accounting_safes", "ليس لديك صلاحية إدارة الصناديق")) return;
  if (!requireGranularPermission(user, res, "perm_safes_operate", "ليس لديك صلاحية تنفيذ حركات سحب من الصندوق، يرجى مراجعة المدير")) return;
  if (!requireGranularPermission(user, res, "perm_accounting_payment", "ليس لديك صلاحية السحب والصرف النقدي")) return;

  const { amount, notes } = req.body;
  const numAmount = Number(amount);
  if (!numAmount || numAmount <= 0) {
    res.status(400).json({ error: "المبلغ مطلوب ويجب أن يكون أكبر من الصفر" });
    return;
  }

  try {
    const safe = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(req.params.id)) as any;
    if (!safe) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }
    if (!canUserAccessSafe(user, safe)) {
      res.status(403).json({ error: "غير مصرح بالسحب من خزينة غير مخصصة لك" });
      return;
    }

    if (Number(safe.balance || 0) < numAmount) {
      res.status(400).json({ error: "رصيد الصندوق الحالي لا يكفي لإتمام عملية السحب" });
      return;
    }

    db.transaction(() => {
      db.prepare("UPDATE safes SET balance = balance - ? WHERE id = ?").run(numAmount, safe.id);
      recordSafeTransaction({
        safe_id: safe.id,
        safe_name: safe.name,
        user_id: user.id,
        user_name: user.name,
        amount: numAmount,
        currency: safe.currency || "ريال",
        statement: `سحب نقدي مباشر: ${notes ? String(notes).trim() : "مسحوبات نقدية"}`,
        reference_number: `WTH-${Date.now().toString().slice(-6)}`,
        operation_type: "withdrawal",
      });
    })();

    try {
      createDoubleEntryJournal(
        new Date().toISOString().slice(0, 10),
        `سحب نقدي مباشر من صندوق [${safe.name}] — البيان: ${notes ?? "مسحوبات نقدية إدارية"}`,
        "voucher",
        safe.id,
        [
          { account_code: "61000", debit: numAmount, credit: 0, description: `مسحوبات ومصاريف مباشرة من صندوق ${safe.name}` },
          { account_code: "11100", debit: 0, credit: numAmount, description: `تخفيض نقدية صندوق ${safe.name}` }
        ]
      );
    } catch (jeErr: any) {
      console.error("Withdrawal journal failed:", jeErr.message);
    }

    logAudit(user.id, user.name, "سحب صندوق", `سحب مبلغ ${numAmount} من صندوق ${safe.name}`);
    res.json({ success: true, new_balance: Number(safe.balance || 0) - numAmount });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ─── OPEN SAFE (فتح صندوق / وردية جديدة) ───
router.post("/safes/:id/open", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_accounting_safes", "ليس لديك صلاحية فتح الصناديق")) return;
  if (!requireGranularPermission(user, res, "perm_safes_operate", "ليس لديك صلاحية فتح أو تشغيل الخزائن، يرجى مراجعة المدير")) return;

  const { opening_balance } = req.body;
  const openAmt = Number(opening_balance ?? 0);
  if (isNaN(openAmt) || openAmt < 0) {
    res.status(400).json({ error: "الرصيد الافتتاحي غير صالح" });
    return;
  }

  try {
    const safe = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(req.params.id)) as any;
    if (!safe) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }
    if (!canUserAccessSafe(user, safe)) {
      res.status(403).json({ error: "غير مصرح بفتح خزينة غير مخصصة لك" });
      return;
    }

    db.transaction(() => {
      db.prepare(`
        UPDATE safes
        SET status = 'open', opening_balance = ?, balance = ?, actual_balance = 0, difference = 0, reconciliation_reason = NULL
        WHERE id = ?
      `).run(openAmt, openAmt, safe.id);

      recordSafeTransaction({
        safe_id: safe.id,
        safe_name: safe.name,
        user_id: user.id,
        user_name: user.name,
        amount: openAmt,
        currency: safe.currency || "ريال",
        statement: `فتح وردية الخزينة برصيد افتتاحي ${openAmt}`,
        reference_number: `OPEN-${Date.now().toString().slice(-6)}`,
        operation_type: "open",
      });
    })();

    logAudit(user.id, user.name, "فتح صندوق", `تم فتح صندوق ${safe.name} برصيد افتتاحي ${openAmt}`);
    res.json({ success: true, status: "open", opening_balance: openAmt });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ─── RECONCILE / REQUEST CLOSE SAFE (تسوية ومطابقة الرصيد الفعلي) ───
router.post("/safes/:id/reconcile", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_accounting_safes", "ليس لديك صلاحية تسوية وإغلاق الصناديق")) return;
  if (!requireGranularPermission(user, res, "perm_safes_operate", "ليس لديك صلاحية تسوية وإغلاق الخزينة، يرجى مراجعة المدير")) return;

  const { actual_balance, reconciliation_reason } = req.body;
  if (actual_balance === undefined || actual_balance === null || isNaN(Number(actual_balance))) {
    res.status(400).json({ error: "الرجاء إدخال الرصيد الفعلي الموجود بالصندوق للمطابقة" });
    return;
  }

  try {
    const safe = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(req.params.id)) as any;
    if (!safe) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }
    if (!canUserAccessSafe(user, safe)) {
      res.status(403).json({ error: "غير مصرح بتسوية خزينة غير مخصصة لك" });
      return;
    }

    const expected = Number(safe.balance || 0);
    const actualNum = Number(actual_balance);
    const diff = Math.round((actualNum - expected) * 100) / 100;

    if (Math.abs(diff) > 0.01 && !String(reconciliation_reason || "").trim()) {
      res.status(400).json({ error: "يوجد عجز أو زيادة في الصندوق! لا يسمح بالإغلاق إلا بعد كتابة سبب العجز/الزيادة بالتفصيل لمطابقة الحسابات." });
      return;
    }

    db.prepare(`
      UPDATE safes
      SET status = 'pending_approval', actual_balance = ?, difference = ?, reconciliation_reason = ?
      WHERE id = ?
    `).run(actualNum, diff, reconciliation_reason ? String(reconciliation_reason).trim() : null, safe.id);

    logAudit(user.id, user.name, "طلب إغلاق وتسوية صندوق", `تقديم طلب تسوية صندوق ${safe.name}: الرصيد الفعلي ${actualNum}، المتوقع ${expected}، الفارق ${diff}`);
    res.json({ success: true, status: "pending_approval", expected, actual: actualNum, difference: diff });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ─── APPROVE RECONCILIATION / CLOSING (اعتماد الإغلاق والتسوية محاسبياً - للمدير أو من يملك perm_safes_manage) ───
router.post("/safes/:id/approve-closing", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_safes_manage", "ليس لديك صلاحية اعتماد إغلاق الصناديق")) return;

  try {
    const safe = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(req.params.id)) as any;
    if (!safe) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }
    if (!isSuperAdminUser(user)) {
      const allowed = getAuthorizedBranchIds(user) || [];
      if (!allowed.includes(Number(safe.branch_id || 1))) {
        res.status(403).json({ error: "غير مصرح باعتماد إغلاق خزينة تابعة لفرع آخر" });
        return;
      }
    }

    if (safe.status !== "pending_approval") {
      res.status(400).json({ error: "الصندوق ليس في حالة انتظار الاعتماد" });
      return;
    }

    const diff = Number(safe.difference || 0);

    db.transaction(() => {
      db.prepare(`
        UPDATE safes
        SET status = 'closed', balance = actual_balance, last_closing_date = datetime('now', 'localtime')
        WHERE id = ?
      `).run(safe.id);

      if (Math.abs(diff) > 0.01) {
        recordSafeTransaction({
          safe_id: safe.id,
          safe_name: safe.name,
          user_id: user.id,
          user_name: user.name,
          amount: diff,
          currency: safe.currency || "ريال",
          statement: `اعتماد تسوية جرد (${diff > 0 ? "زيادة" : "عجز"}): ${safe.reconciliation_reason || "إقفال ومطابقة الصندوق"}`,
          reference_number: `ADJ-${Date.now().toString().slice(-6)}`,
          operation_type: "adjustment",
        });
      }
    })();

    if (Math.abs(diff) > 0.01) {
      try {
        if (diff > 0) {
          createDoubleEntryJournal(
            new Date().toISOString().slice(0, 10),
            `اعتماد زيادة صندوق [${safe.name}] عند الإغلاق المالي`,
            "shift_difference",
            safe.id,
            [
              { account_code: "11100", debit: Math.abs(diff), credit: 0, description: `زيادة نقدية معتمدة بصندوق ${safe.name}` },
              { account_code: "41000", debit: 0, credit: Math.abs(diff), description: `أرباح وإيرادات فروقات جرد صناديق الكاشير` }
            ]
          );
        } else {
          createDoubleEntryJournal(
            new Date().toISOString().slice(0, 10),
            `اعتماد عجز صندوق [${safe.name}] عند الإغلاق المالي`,
            "shift_difference",
            safe.id,
            [
              { account_code: "62000", debit: Math.abs(diff), credit: 0, description: `خسائر وعجز نقدية معتمد بصندوق ${safe.name}` },
              { account_code: "11100", debit: 0, credit: Math.abs(diff), description: `تخفيض رصيد صندوق ${safe.name} بقيمة العجز` }
            ]
          );
        }
      } catch (journalErr: any) {
        console.error("Shift reconciliation journal failed:", journalErr.message);
      }
    }

    logAudit(user.id, user.name, "اعتماد إغلاق صندوق", `تم اعتماد الإغلاق النهائي وتصفية فروقات صندوق ${safe.name}`);
    res.json({ success: true, status: "closed" });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ─── REJECT CLOSING (رفض الإغلاق وإعادة الصندوق للمراجعة) ───
router.post("/safes/:id/reject-closing", (req, res) => {
  const user = requireAuth(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_safes_manage", "ليس لديك صلاحية رفض إغلاق الصناديق")) return;

  try {
    const safe = db.prepare("SELECT * FROM safes WHERE id = ?").get(Number(req.params.id)) as any;
    if (!safe) {
      res.status(404).json({ error: "الصندوق غير موجود" });
      return;
    }
    if (!isSuperAdminUser(user)) {
      const allowed = getAuthorizedBranchIds(user) || [];
      if (!allowed.includes(Number(safe.branch_id || 1))) {
        res.status(403).json({ error: "غير مصرح بالتعديل على خزينة تابعة لفرع آخر" });
        return;
      }
    }

    if (safe.status !== "pending_approval") {
      res.status(400).json({ error: "الصندوق ليس في حالة انتظار الاعتماد" });
      return;
    }

    db.prepare(`
      UPDATE safes
      SET status = 'open', actual_balance = 0, difference = 0, reconciliation_reason = NULL
      WHERE id = ?
    `).run(safe.id);

    logAudit(user.id, user.name, "رفض إغلاق صندوق", `تم رفض إغلاق صندوق ${safe.name} وإعادته للمراجعة وإعادة المطابقة الفورية`);
    res.json({ success: true, status: "open" });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
