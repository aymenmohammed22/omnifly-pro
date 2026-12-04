import { db } from "./sqlite";

export interface BranchMetricsFilter {
  dateFrom?: string;
  dateTo?: string;
  operationType?: string; // 'all' | 'flights' | 'hotels' | 'visas' | 'pos' | 'invoices'
}

export interface BranchSummaryRow {
  id: number;
  branch_id: number;
  name: string;
  code: string;
  branch_number: string;
  branch_type: string;
  parent_branch_id: number | null;
  parent_branch_name: string | null;
  active: boolean;
  city: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  base_currency: string;
  doc_prefix: string;
  manager_user_id: number | null;
  manager_name: string | null;
  manager_username: string | null;
  manager_phone: string | null;
  operation_start_date: string | null;
  created_at: string | null;

  // Counts
  users_count: number;
  active_users_count: number;
  employees_count: number;
  safes_count: number;
  warehouses_count: number;
  active_shifts_count: number;
  total_shifts_count: number;
  bookings_count: number;
  flights_count: number;
  visas_count: number;
  hotels_count: number;
  invoices_count: number;
  pos_orders_count: number;
  expenses_count: number;
  journal_entries_count: number;

  // Financials
  gross_sales: number;
  collected_revenues: number;
  pos_sales: number;
  pos_returns: number;
  bookings_sales: number;
  visas_sales: number;
  hotels_sales: number;
  invoices_total: number;
  invoices_paid: number;
  invoices_remaining: number;
  total_cost: number;
  expenses_total: number;
  commissions_total: number;
  net_profit: number;
  safes_balance: number;
  inventory_valuation: number;
}

function buildDateFilter(dateExpr: string, dateFrom?: string, dateTo?: string): { sql: string; params: any[] } {
  const params: any[] = [];
  let sql = "";
  if (dateFrom && dateFrom.trim()) {
    sql += ` AND substr(${dateExpr}, 1, 10) >= ? `;
    params.push(dateFrom.trim().slice(0, 10));
  }
  if (dateTo && dateTo.trim()) {
    sql += ` AND substr(${dateExpr}, 1, 10) <= ? `;
    params.push(dateTo.trim().slice(0, 10));
  }
  return { sql, params };
}

export function computeSingleBranchSummary(targetDb: any, branch: any, filter: BranchMetricsFilter = {}): BranchSummaryRow {
  const bId = Number(branch.id);
  const { dateFrom, dateTo, operationType = "all" } = filter;

  // Users & Employees
  const userStats = targetDb.prepare(`
    SELECT
      COUNT(*) as total_users,
      COALESCE(SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END), 0) as active_users
    FROM users
    WHERE COALESCE(branch_id, default_branch_id, 1) = ?
      AND LOWER(TRIM(role)) != 'developer'
      AND LOWER(TRIM(username)) != 'developer'
  `).get(bId) as any;

  const empStats = targetDb.prepare(`
    SELECT COUNT(*) as cnt
    FROM hr_employees
    WHERE COALESCE(branch_id, 1) = ? AND COALESCE(active, 1) = 1
  `).get(bId) as any;

  // Safes & Shifts
  const safeStats = targetDb.prepare(`
    SELECT COUNT(*) as cnt, COALESCE(SUM(COALESCE(balance, 0)), 0) as bal
    FROM safes
    WHERE COALESCE(branch_id, 1) = ? AND COALESCE(active, 1) = 1
  `).get(bId) as any;

  const whStats = targetDb.prepare(`
    SELECT COUNT(*) as cnt
    FROM warehouses
    WHERE COALESCE(branch_id, 1) = ? AND COALESCE(active, 1) = 1
  `).get(bId) as any;

  const shiftStats = targetDb.prepare(`
    SELECT
      COUNT(*) as total_shifts,
      COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) as open_shifts
    FROM cash_shifts
    WHERE COALESCE(branch_id, 1) = ?
  `).get(bId) as any;

  // Bookings (Flights & general travel bookings)
  const bkDate = buildDateFilter("COALESCE(issue_date, created_at)", dateFrom, dateTo);
  const bkStats = targetDb.prepare(`
    SELECT
      COUNT(*) as cnt,
      COALESCE(SUM(CASE WHEN LOWER(COALESCE(service_type, 'flight')) = 'flight' THEN 1 ELSE 0 END), 0) as flights_cnt,
      COALESCE(SUM(COALESCE(selling_price, 0)), 0) as sales,
      COALESCE(SUM(COALESCE(cost_price, 0)), 0) as cost,
      COALESCE(SUM(CASE WHEN COALESCE(profit, 0) != 0 THEN profit ELSE (COALESCE(selling_price, 0) - COALESCE(cost_price, 0)) END), 0) as profit,
      COALESCE(SUM(COALESCE(paid_amount, 0)), 0) as paid,
      COALESCE(SUM(COALESCE(commission, 0)), 0) as comm
    FROM travel_bookings
    WHERE COALESCE(branch_id, 1) = ?
      AND LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'canceled', 'void', 'refunded')
      ${bkDate.sql}
  `).get(bId, ...bkDate.params) as any;

  // Visas
  const visaDate = buildDateFilter("COALESCE(application_date, created_at)", dateFrom, dateTo);
  const visaStats = targetDb.prepare(`
    SELECT
      COUNT(*) as cnt,
      COALESCE(SUM(COALESCE(selling_price, 0)), 0) as sales,
      COALESCE(SUM(COALESCE(cost_price, 0)), 0) as cost,
      COALESCE(SUM(COALESCE(selling_price, 0) - COALESCE(cost_price, 0)), 0) as profit,
      COALESCE(SUM(CASE WHEN LOWER(COALESCE(payment_status, 'paid')) = 'paid' THEN COALESCE(selling_price, 0) ELSE COALESCE(paid_amount, 0) END), 0) as paid
    FROM travel_visas
    WHERE COALESCE(branch_id, 1) = ?
      AND LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'canceled', 'rejected', 'void', 'refunded')
      ${visaDate.sql}
  `).get(bId, ...visaDate.params) as any;

  // Hotels
  const htlDate = buildDateFilter("COALESCE(issue_date, check_in, created_at)", dateFrom, dateTo);
  const htlStats = targetDb.prepare(`
    SELECT
      COUNT(*) as cnt,
      COALESCE(SUM(COALESCE(selling_price, 0)), 0) as sales,
      COALESCE(SUM(COALESCE(cost_price, 0)), 0) as cost,
      COALESCE(SUM(CASE WHEN COALESCE(profit, 0) != 0 THEN profit ELSE (COALESCE(selling_price, 0) - COALESCE(cost_price, 0)) END), 0) as profit,
      COALESCE(SUM(COALESCE(paid_amount, 0)), 0) as paid
    FROM travel_hotels
    WHERE COALESCE(branch_id, 1) = ?
      AND LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'canceled', 'void', 'refunded')
      ${htlDate.sql}
  `).get(bId, ...htlDate.params) as any;

  // Travel Invoices
  const invDate = buildDateFilter("COALESCE(invoice_date, created_at)", dateFrom, dateTo);
  const invStats = targetDb.prepare(`
    SELECT
      COUNT(*) as cnt,
      COALESCE(SUM(COALESCE(net_selling, grand_total, selling_subtotal, 0)), 0) as total,
      COALESCE(SUM(COALESCE(paid_amount, 0)), 0) as paid,
      COALESCE(SUM(COALESCE(remaining_amount, 0)), 0) as remaining,
      COALESCE(SUM(COALESCE(net_profit, 0)), 0) as profit,
      COALESCE(SUM(COALESCE(total_commission, 0)), 0) as comm
    FROM travel_invoices
    WHERE COALESCE(branch_id, 1) = ?
      AND LOWER(COALESCE(status, 'confirmed')) NOT IN ('cancelled', 'canceled', 'void', 'draft')
      ${invDate.sql}
  `).get(bId, ...invDate.params) as any;

  // POS Orders & Returns
  const ordDate = buildDateFilter("created_at", dateFrom, dateTo);
  const ordStats = targetDb.prepare(`
    SELECT
      COUNT(*) as cnt,
      COALESCE(SUM(COALESCE(total, 0)), 0) as sales,
      COALESCE(SUM(COALESCE(cash_amount, 0) + COALESCE(card_amount, 0)), 0) as collected
    FROM orders
    WHERE COALESCE(branch_id, 1) = ?
      AND LOWER(COALESCE(status, 'completed')) NOT IN ('cancelled', 'canceled', 'void', 'refunded')
      ${ordDate.sql}
  `).get(bId, ...ordDate.params) as any;

  const ordCostRow = targetDb.prepare(`
    SELECT COALESCE(SUM(oi.quantity * COALESCE(p.cost, 0)), 0) as cogs
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    LEFT JOIN products p ON p.id = oi.product_id
    WHERE COALESCE(o.branch_id, 1) = ?
      AND LOWER(COALESCE(o.status, 'completed')) NOT IN ('cancelled', 'canceled', 'void', 'refunded')
      ${ordDate.sql.replace("created_at", "o.created_at")}
  `).get(bId, ...ordDate.params) as any;

  const retDate = buildDateFilter("created_at", dateFrom, dateTo);
  const retStats = targetDb.prepare(`
    SELECT COALESCE(SUM(COALESCE(total_refund, 0)), 0) as refunds
    FROM returns
    WHERE COALESCE(branch_id, 1) = ?
      AND LOWER(COALESCE(status, 'approved')) NOT IN ('cancelled', 'canceled', 'rejected')
      ${retDate.sql}
  `).get(bId, ...retDate.params) as any;

  // Expenses
  const expDate = buildDateFilter("COALESCE(expense_date, created_at)", dateFrom, dateTo);
  const expStats = targetDb.prepare(`
    SELECT COUNT(*) as cnt, COALESCE(SUM(COALESCE(amount, 0)), 0) as total
    FROM expenses
    WHERE COALESCE(branch_id, 1) = ?
      ${expDate.sql}
  `).get(bId, ...expDate.params) as any;

  // Journal Entries
  const jeDate = buildDateFilter("COALESCE(entry_date, created_at)", dateFrom, dateTo);
  const jeStats = targetDb.prepare(`
    SELECT COUNT(*) as cnt
    FROM journal_entries
    WHERE COALESCE(branch_id, 1) = ?
      ${jeDate.sql}
  `).get(bId, ...jeDate.params) as any;

  // Inventory valuation
  let inventoryValuation = 0;
  try {
    const wsVal = targetDb.prepare(`
      SELECT COALESCE(SUM(ws.stock * COALESCE(p.cost, p.price, 0)), 0) as val
      FROM warehouse_stocks ws
      JOIN warehouses w ON w.id = ws.warehouse_id
      JOIN products p ON p.id = ws.product_id
      WHERE COALESCE(w.branch_id, 1) = ?
    `).get(bId) as any;
    inventoryValuation = Number(wsVal?.val || 0);
    if (inventoryValuation === 0 && bId === 1) {
      const prodVal = targetDb.prepare(`
        SELECT COALESCE(SUM(COALESCE(stock, 0) * COALESCE(cost, price, 0)), 0) as val
        FROM products WHERE COALESCE(active, 1) = 1
      `).get() as any;
      inventoryValuation = Number(prodVal?.val || 0);
    }
  } catch {}

  const posSales = Number(ordStats?.sales || 0);
  const posReturns = Number(retStats?.refunds || 0);
  const netPosSales = Math.max(0, posSales - posReturns);
  const posCost = Number(ordCostRow?.cogs || 0);
  const posCollected = Number(ordStats?.collected || 0);

  const bkSales = Number(bkStats?.sales || 0);
  const bkCost = Number(bkStats?.cost || 0);
  const bkProfit = Number(bkStats?.profit || 0);
  const bkPaid = Number(bkStats?.paid || 0);

  const visaSales = Number(visaStats?.sales || 0);
  const visaCost = Number(visaStats?.cost || 0);
  const visaProfit = Number(visaStats?.profit || 0);
  const visaPaid = Number(visaStats?.paid || 0);

  const htlSales = Number(htlStats?.sales || 0);
  const htlCost = Number(htlStats?.cost || 0);
  const htlProfit = Number(htlStats?.profit || 0);
  const htlPaid = Number(htlStats?.paid || 0);

  const invTotal = Number(invStats?.total || 0);
  const invPaid = Number(invStats?.paid || 0);
  const invRemaining = Number(invStats?.remaining || 0);
  const invProfit = Number(invStats?.profit || 0);

  const expensesTotal = Number(expStats?.total || 0);
  const commissionsTotal = Number(bkStats?.comm || 0) + Number(invStats?.comm || 0);

  let grossSales = netPosSales + bkSales + visaSales + htlSales;
  let totalCost = posCost + bkCost + visaCost + htlCost;
  let collectedRevenues = posCollected + bkPaid + visaPaid + htlPaid;
  let grossProfit = (netPosSales - posCost) + bkProfit + visaProfit + htlProfit;

  if (operationType === "flights") {
    grossSales = bkSales;
    totalCost = bkCost;
    collectedRevenues = bkPaid;
    grossProfit = bkProfit;
  } else if (operationType === "visas") {
    grossSales = visaSales;
    totalCost = visaCost;
    collectedRevenues = visaPaid;
    grossProfit = visaProfit;
  } else if (operationType === "hotels") {
    grossSales = htlSales;
    totalCost = htlCost;
    collectedRevenues = htlPaid;
    grossProfit = htlProfit;
  } else if (operationType === "pos") {
    grossSales = netPosSales;
    totalCost = posCost;
    collectedRevenues = posCollected;
    grossProfit = netPosSales - posCost;
  } else if (operationType === "invoices") {
    grossSales = invTotal;
    totalCost = Math.max(0, invTotal - invProfit);
    collectedRevenues = invPaid;
    grossProfit = invProfit;
  }

  const netProfit = operationType === "all" ? grossProfit - expensesTotal : grossProfit;

  return {
    id: bId,
    branch_id: bId,
    name: branch.name,
    code: branch.code || `BR-${bId}`,
    branch_number: branch.branch_number || `BR-${String(bId).padStart(3, "0")}`,
    branch_type: branch.branch_type || (bId === 1 ? "main" : "sub"),
    parent_branch_id: branch.parent_branch_id ?? null,
    parent_branch_name: branch.parent_branch_name ?? null,
    active: Boolean(branch.active),
    city: branch.city ?? null,
    country: branch.country ?? null,
    phone: branch.phone ?? null,
    email: branch.email ?? null,
    base_currency: branch.base_currency || "SAR",
    doc_prefix: branch.doc_prefix || branch.code || `BR${bId}`,
    manager_user_id: branch.manager_user_id ?? null,
    manager_name: branch.manager_name ?? branch.manager_user_name ?? null,
    manager_username: branch.manager_username ?? null,
    manager_phone: branch.manager_phone ?? null,
    operation_start_date: branch.operation_start_date ?? null,
    created_at: branch.created_at ?? null,

    users_count: Number(userStats?.total_users || 0),
    active_users_count: Number(userStats?.active_users || 0),
    employees_count: Number(empStats?.cnt || 0),
    safes_count: Number(safeStats?.cnt || 0),
    warehouses_count: Number(whStats?.cnt || 0),
    active_shifts_count: Number(shiftStats?.open_shifts || 0),
    total_shifts_count: Number(shiftStats?.total_shifts || 0),
    bookings_count: Number(bkStats?.cnt || 0),
    flights_count: Number(bkStats?.flights_cnt || 0),
    visas_count: Number(visaStats?.cnt || 0),
    hotels_count: Number(htlStats?.cnt || 0),
    invoices_count: Number(invStats?.cnt || 0),
    pos_orders_count: Number(ordStats?.cnt || 0),
    expenses_count: Number(expStats?.cnt || 0),
    journal_entries_count: Number(jeStats?.cnt || 0),

    gross_sales: Math.round(grossSales * 100) / 100,
    collected_revenues: Math.round(collectedRevenues * 100) / 100,
    pos_sales: Math.round(netPosSales * 100) / 100,
    pos_returns: Math.round(posReturns * 100) / 100,
    bookings_sales: Math.round(bkSales * 100) / 100,
    visas_sales: Math.round(visaSales * 100) / 100,
    hotels_sales: Math.round(htlSales * 100) / 100,
    invoices_total: Math.round(invTotal * 100) / 100,
    invoices_paid: Math.round(invPaid * 100) / 100,
    invoices_remaining: Math.round(invRemaining * 100) / 100,
    total_cost: Math.round(totalCost * 100) / 100,
    expenses_total: Math.round(expensesTotal * 100) / 100,
    commissions_total: Math.round(commissionsTotal * 100) / 100,
    net_profit: Math.round(netProfit * 100) / 100,
    safes_balance: Math.round(Number(safeStats?.bal || 0) * 100) / 100,
    inventory_valuation: Math.round(inventoryValuation * 100) / 100,
  };
}

export function getBranchesEnrichedList(targetDb: any = db, allowedBranchIds: number[] | null = null): any[] {
  let sql = `
    SELECT b.*,
           pb.name as parent_branch_name,
           mu.username as manager_username,
           mu.name as manager_user_name,
           mu.active as manager_user_active,
           COALESCE(mu.must_change_password, 0) as manager_must_change_password,
           (SELECT COUNT(*) FROM users u WHERE COALESCE(u.branch_id, u.default_branch_id, 1) = b.id AND LOWER(TRIM(u.role)) != 'developer') as users_count,
           (SELECT COUNT(*) FROM hr_employees e WHERE COALESCE(e.branch_id, 1) = b.id AND COALESCE(e.active, 1) = 1) as employees_count,
           (SELECT COUNT(*) FROM safes s WHERE COALESCE(s.branch_id, 1) = b.id AND COALESCE(s.active, 1) = 1) as safes_count,
           (SELECT COALESCE(SUM(COALESCE(s.balance, 0)), 0) FROM safes s WHERE COALESCE(s.branch_id, 1) = b.id AND COALESCE(s.active, 1) = 1) as safes_balance,
           (SELECT COUNT(*) FROM warehouses w WHERE COALESCE(w.branch_id, 1) = b.id AND COALESCE(w.active, 1) = 1) as warehouses_count
    FROM branches b
    LEFT JOIN branches pb ON pb.id = b.parent_branch_id
    LEFT JOIN users mu ON mu.id = b.manager_user_id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (allowedBranchIds !== null) {
    if (allowedBranchIds.length === 0) return [];
    sql += ` AND b.id IN (${allowedBranchIds.map(() => "?").join(",")}) `;
    params.push(...allowedBranchIds);
  }
  sql += ` ORDER BY CASE WHEN b.id = 1 OR b.branch_type = 'main' THEN 0 ELSE 1 END, b.name ASC `;
  return targetDb.prepare(sql).all(...params);
}
