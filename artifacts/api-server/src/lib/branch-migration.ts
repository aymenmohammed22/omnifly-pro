import { runWebsiteBranchMigrations } from "./website-branch-engine";

type DatabaseWrapper = any;

function safeAlter(targetDb: any, sql: string) {
  try {
    targetDb.exec(sql);
  } catch {}
}

function safeAddColumn(targetDb: any, table: string, col: string, def: string) {
  safeAlter(targetDb, `ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

export function seedBranchDocumentNumberingConfig(targetDb: any, branchId: number, rawPrefix?: string | null) {
  try {
    const cleanTag = String(rawPrefix || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "")
      .slice(0, 12) || (branchId === 1 ? "MAIN" : `BR${branchId}`);

    const types: Array<[string, string]> = [
      ["invoice", `INV-${cleanTag}`],
      ["ticket", `TKT-${cleanTag}`],
      ["booking", `RES-${cleanTag}`],
      ["visa", `VSA-${cleanTag}`],
      ["receipt_voucher", `REC-${cleanTag}`],
      ["payment_voucher", `PAY-${cleanTag}`],
      ["expense", `EXP-${cleanTag}`],
      ["hotel_voucher", `HTL-${cleanTag}`],
      ["quotation", `QUO-${cleanTag}`],
      ["package", `PKG-${cleanTag}`],
      ["cash_transfer", `CTRF-${cleanTag}`],
      ["inventory_transfer", `ITRF-${cleanTag}`],
      ["order", `ORD-${cleanTag}`],
    ];

    const stmt = targetDb.prepare(`
      INSERT OR IGNORE INTO document_numbering_config (branch_id, doc_type, prefix, use_year, seq_length, current_seq, suffix)
      VALUES (?, ?, ?, 1, 5, 0, '')
    `);
    for (const [docType, prefix] of types) {
      stmt.run(branchId, docType, prefix);
    }
  } catch (err) {
    console.error("seedBranchDocumentNumberingConfig error:", err);
  }
}

export function runMultiBranchMigrations(targetDb: any) {
  if (!targetDb) return;

  // 1. Expand branches table with full centralized ERP sections
  const branchAlterCols: Array<[string, string]> = [
    ["branch_number", "TEXT"],
    ["branch_type", "TEXT DEFAULT 'sub'"],
    ["parent_branch_id", "INTEGER REFERENCES branches(id)"],
    ["created_at", "TEXT"],
    ["operation_start_date", "TEXT"],
    ["secondary_phone", "TEXT"],
    ["country", "TEXT DEFAULT 'اليمن'"],
    ["geo_location", "TEXT"],
    ["manager_user_id", "INTEGER REFERENCES users(id)"],
    ["manager_phone", "TEXT"],
    ["manager_email", "TEXT"],
    ["manager_title", "TEXT DEFAULT 'مدير فرع'"],
    ["admin_notes", "TEXT"],
    ["base_currency", "TEXT DEFAULT 'SAR'"],
    ["allow_extra_currencies", "INTEGER DEFAULT 1"],
    ["default_safe_id", "INTEGER"],
    ["default_warehouse_id", "INTEGER"],
    ["default_cost_center_id", "INTEGER"],
    ["doc_prefix", "TEXT"],
    ["tax_enabled", "INTEGER DEFAULT 1"],
    ["revenue_account_id", "INTEGER"],
    ["expense_account_id", "INTEGER"],
    ["cash_account_id", "INTEGER"],
    ["fiscal_year_start", "TEXT"],
    ["fiscal_year_end", "TEXT"],
    ["archived_at", "TEXT"],
  ];
  for (const [col, def] of branchAlterCols) {
    safeAddColumn(targetDb, "branches", col, def);
  }

  // Unique branch code partial index (case-insensitive when non-empty)
  safeAlter(
    targetDb,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_branches_code_unique ON branches(UPPER(TRIM(code))) WHERE code IS NOT NULL AND TRIM(code) != ''"
  );

  // Ensure Main Branch #1 exists cleanly and preserve existing user values
  try {
    const b1 = targetDb.prepare("SELECT id, name, code, branch_number, doc_prefix, created_at FROM branches WHERE id = 1").get() as any;
    if (!b1) {
      targetDb.prepare(`
        INSERT OR IGNORE INTO branches (
          id, name, code, branch_number, branch_type, doc_prefix, active, base_currency, created_at, operation_start_date
        ) VALUES (1, 'الفرع الرئيسي', 'MAIN-01', 'BR-001', 'main', 'MAIN', 1, 'SAR', datetime('now', 'localtime'), date('now', 'localtime'))
      `).run();
    } else {
      targetDb.prepare(`
        UPDATE branches SET
          branch_type = 'main',
          code = COALESCE(NULLIF(TRIM(code), ''), 'MAIN-01'),
          branch_number = COALESCE(NULLIF(TRIM(branch_number), ''), 'BR-001'),
          doc_prefix = COALESCE(NULLIF(TRIM(doc_prefix), ''), 'MAIN'),
          base_currency = COALESCE(NULLIF(TRIM(base_currency), ''), 'SAR'),
          created_at = COALESCE(created_at, datetime('now', 'localtime'))
        WHERE id = 1
      `).run();
    }

    targetDb.prepare(`
      UPDATE branches SET
        branch_type = COALESCE(NULLIF(TRIM(branch_type), ''), 'sub'),
        parent_branch_id = COALESCE(parent_branch_id, CASE WHEN id != 1 THEN 1 ELSE NULL END),
        branch_number = COALESCE(NULLIF(TRIM(branch_number), ''), 'BR-' || printf('%03d', id)),
        doc_prefix = COALESCE(NULLIF(TRIM(doc_prefix), ''), NULLIF(TRIM(code), ''), 'BR' || id),
        base_currency = COALESCE(NULLIF(TRIM(base_currency), ''), 'SAR'),
        created_at = COALESCE(created_at, datetime('now', 'localtime'))
      WHERE id != 1
    `).run();
  } catch (err) {
    console.error("Ensure Main Branch #1 error:", err);
  }

  // 2. Expand users table for Multi-Branch RBAC, security policy & lockout
  const userAlterCols: Array<[string, string]> = [
    ["must_change_password", "INTEGER NOT NULL DEFAULT 0"],
    ["failed_login_attempts", "INTEGER NOT NULL DEFAULT 0"],
    ["locked_until", "TEXT"],
    ["can_access_all_branches", "INTEGER NOT NULL DEFAULT 0"],
    ["managed_branch_ids", "TEXT"],
    ["perm_approve", "INTEGER NOT NULL DEFAULT 0"],
    ["perm_export", "INTEGER NOT NULL DEFAULT 1"],
    ["perm_audit", "INTEGER NOT NULL DEFAULT 0"],
    ["default_branch_id", "INTEGER DEFAULT 1"],
    ["branch_id", "INTEGER REFERENCES branches(id)"],
  ];
  for (const [col, def] of userAlterCols) {
    safeAddColumn(targetDb, "users", col, def);
  }

  try {
    targetDb.prepare(`
      UPDATE users SET
        branch_id = COALESCE(branch_id, default_branch_id, 1),
        default_branch_id = COALESCE(default_branch_id, branch_id, 1)
      WHERE branch_id IS NULL OR default_branch_id IS NULL
    `).run();

    targetDb.prepare(`
      UPDATE users SET
        can_access_all_branches = 1,
        perm_approve = 1,
        perm_audit = 1
      WHERE LOWER(TRIM(role)) IN ('super_admin', 'admin', 'developer', 'general_manager', 'مدير', 'مدير عام', 'مدير عام الشركة')
         OR LOWER(TRIM(username)) IN ('admin', 'developer')
    `).run();
  } catch {}

  // 3. Ensure branch_id exists across ALL operational, travel, inventory, HR & accounting tables
  const tablesNeedingBranchId = [
    "orders",
    "returns",
    "expenses",
    "vouchers",
    "journal_entries",
    "customers",
    "safes",
    "cash_shifts",
    "hr_employees",
    "hr_departments",
    "hr_salaries",
    "travel_bookings",
    "travel_visas",
    "travel_hotels",
    "travel_invoices",
    "travel_quotations",
    "travel_procurement_orders",
    "travel_procurement_invoices",
    "travel_supplier_payments",
    "travel_commissions",
    "travel_service_returns",
    "travel_ticket_refunds",
    "travel_booking_modifications",
    "travel_bus_bookings",
    "travel_insurances",
    "travel_packages",
    "travel_transports",
    "travel_approvals",
    "travel_notifications",
    "travel_tasks",
    "purchase_orders",
    "purchase_requests",
    "purchase_invoices",
    "purchase_returns",
    "supplier_payments",
    "stock_movements",
    "stock_transfers",
    "stock_issue_vouchers",
    "stock_receipt_vouchers",
    "stock_return_vouchers",
    "stock_waste_records",
    "stocktakes",
    "bank_accounts",
    "fixed_assets",
    "cost_centers",
  ];

  for (const tbl of tablesNeedingBranchId) {
    safeAddColumn(targetDb, tbl, "branch_id", "INTEGER DEFAULT 1");
    safeAlter(targetDb, `UPDATE ${tbl} SET branch_id = 1 WHERE branch_id IS NULL`);
  }

  // Ensure warehouses without branch_id default cleanly to Main Branch #1
  safeAlter(targetDb, "UPDATE warehouses SET branch_id = 1 WHERE branch_id IS NULL");

  // 4. Extend audit_logs with module, outcome, failure_reason, branch_id
  safeAddColumn(targetDb, "audit_logs", "branch_id", "INTEGER DEFAULT 1");
  safeAddColumn(targetDb, "audit_logs", "module", "TEXT");
  safeAddColumn(targetDb, "audit_logs", "outcome", "TEXT DEFAULT 'success'");
  safeAddColumn(targetDb, "audit_logs", "failure_reason", "TEXT");
  safeAlter(targetDb, "UPDATE audit_logs SET branch_id = 1 WHERE branch_id IS NULL");

  // 5. Create inter-branch transfers tables
  safeAlter(
    targetDb,
    `
    CREATE TABLE IF NOT EXISTS branch_cash_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_number TEXT UNIQUE NOT NULL,
      from_branch_id INTEGER NOT NULL REFERENCES branches(id),
      to_branch_id INTEGER NOT NULL REFERENCES branches(id),
      from_safe_id INTEGER NOT NULL REFERENCES safes(id),
      to_safe_id INTEGER NOT NULL REFERENCES safes(id),
      amount REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'SAR',
      exchange_rate REAL NOT NULL DEFAULT 1.0,
      transfer_date TEXT NOT NULL,
      reason TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      journal_entry_id INTEGER REFERENCES journal_entries(id),
      created_by_user_id INTEGER,
      created_by_name TEXT,
      approved_by_user_id INTEGER,
      approved_by_name TEXT,
      approved_at TEXT,
      completed_by_user_id INTEGER,
      completed_by_name TEXT,
      completed_at TEXT,
      rejected_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS branch_inventory_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_number TEXT UNIQUE NOT NULL,
      from_branch_id INTEGER NOT NULL REFERENCES branches(id),
      to_branch_id INTEGER NOT NULL REFERENCES branches(id),
      from_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      to_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      transfer_date TEXT NOT NULL,
      notes TEXT,
      receiving_notes TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      created_by_user_id INTEGER,
      created_by_name TEXT,
      approved_by_name TEXT,
      approved_at TEXT,
      received_by_name TEXT,
      received_at TEXT,
      rejected_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS branch_inventory_transfer_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER NOT NULL REFERENCES branch_inventory_transfers(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0
    );
    `
  );

  // 6. Ensure warehouse_stocks uniqueness & default warehouse linkage
  safeAlter(
    targetDb,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_stocks_unique ON warehouse_stocks(warehouse_id, product_id)"
  );

  try {
    const whCount = (targetDb.prepare("SELECT COUNT(*) as c FROM warehouses").get() as any)?.c || 0;
    if (whCount === 0) {
      targetDb.prepare("INSERT INTO warehouses (branch_id, name, location, active) VALUES (1, 'المستودع الرئيسي', 'الفرع الرئيسي', 1)").run();
    }
    const safeCount = (targetDb.prepare("SELECT COUNT(*) as c FROM safes").get() as any)?.c || 0;
    if (safeCount === 0) {
      targetDb.prepare("INSERT INTO safes (name, balance, currency, branch_id, active) VALUES ('الصندوق الرئيسي', 0, 'SAR', 1, 1)").run();
    }
    const mainSafe = targetDb.prepare("SELECT id FROM safes WHERE branch_id = 1 ORDER BY id ASC LIMIT 1").get() as any;
    const mainWh = targetDb.prepare("SELECT id FROM warehouses WHERE branch_id = 1 ORDER BY id ASC LIMIT 1").get() as any;
    const mainCc = targetDb.prepare("SELECT id FROM cost_centers WHERE branch_id = 1 ORDER BY id ASC LIMIT 1").get() as any;
    targetDb.prepare(`
      UPDATE branches SET
        default_safe_id = COALESCE(default_safe_id, ?),
        default_warehouse_id = COALESCE(default_warehouse_id, ?),
        default_cost_center_id = COALESCE(default_cost_center_id, ?)
      WHERE id = 1
    `).run(mainSafe?.id ?? null, mainWh?.id ?? null, mainCc?.id ?? null);
  } catch {}

  // Ensure all existing branches have document numbering configs
  try {
    const allBranches = targetDb.prepare("SELECT id, code, doc_prefix FROM branches").all() as any[];
    for (const b of allBranches) {
      seedBranchDocumentNumberingConfig(targetDb, Number(b.id), b.doc_prefix || b.code);
    }
  } catch {}

  // 7. Create helpful branch indexes
  const indexSql = `
    CREATE INDEX IF NOT EXISTS idx_orders_branch ON orders(branch_id);
    CREATE INDEX IF NOT EXISTS idx_expenses_branch ON expenses(branch_id);
    CREATE INDEX IF NOT EXISTS idx_vouchers_branch ON vouchers(branch_id);
    CREATE INDEX IF NOT EXISTS idx_je_branch ON journal_entries(branch_id);
    CREATE INDEX IF NOT EXISTS idx_tb_branch ON travel_bookings(branch_id);
    CREATE INDEX IF NOT EXISTS idx_tv_branch ON travel_visas(branch_id);
    CREATE INDEX IF NOT EXISTS idx_th_branch ON travel_hotels(branch_id);
    CREATE INDEX IF NOT EXISTS idx_tinv_branch ON travel_invoices(branch_id);
    CREATE INDEX IF NOT EXISTS idx_safes_branch ON safes(branch_id);
    CREATE INDEX IF NOT EXISTS idx_shifts_branch ON cash_shifts(branch_id);
    CREATE INDEX IF NOT EXISTS idx_users_branch ON users(branch_id);
    CREATE INDEX IF NOT EXISTS idx_audit_branch ON audit_logs(branch_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_bct_branches ON branch_cash_transfers(from_branch_id, to_branch_id, status);
    CREATE INDEX IF NOT EXISTS idx_bit_branches ON branch_inventory_transfers(from_branch_id, to_branch_id, status);
  `;
  safeAlter(targetDb, indexSql);

  // 8. Unified Multi-Branch Website schema & safe migrations
  try {
    runWebsiteBranchMigrations(targetDb);
  } catch (err) {
    console.error("runWebsiteBranchMigrations error:", err);
  }
}
