import path from "node:path";
import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, renameSync, existsSync, unlinkSync, copyFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as nodeSqlite from "node:sqlite";
import { getCurrentTenantId, getTenantContext, runWithTenant } from "./tenant-context";
import { initHybridCoreTables, ensureSyncMetadataAndTriggers } from "./hybrid-sync-schema";
import { getTenantSqlitePath, resolveLocalSqlitePath } from "./db-paths";
import {
  markPostgresDbDirty,
  registerDbSnapshotSource,
  removePostgresTenantSnapshot,
} from "./pg-persistence";
import { runMultiBranchMigrations } from "./branch-migration";
import { ensureLanTablesInitialized } from "./lan-schema";

const moduleDir = typeof __dirname !== "undefined"
  ? __dirname
  : process.cwd();

const requireTarget = typeof __filename !== "undefined" 
  ? __filename 
  : (typeof process !== "undefined" ? path.join(process.cwd(), "index.js") : "./index.js");

// Use global require if available (CommonJS production build), otherwise fallback to createRequire
const localRequire = typeof require !== "undefined" 
  ? require 
  : createRequire(requireTarget);

let DatabaseSyncClass: any;

function initSqliteEngine(): any {
  try {
    const BS = localRequire("better-sqlite3");
    try {
      const testDb = new BS(":memory:");
      testDb.close();
      return BS;
    } catch (bindErr: any) {
      const resPath = (typeof process !== "undefined" && (process as any).resourcesPath) ? (process as any).resourcesPath : "";
      const candidateBinaries = [
        process.env.BETTER_SQLITE3_BINARY,
        path.join(process.cwd(), "better_sqlite3.node"),
        resPath ? path.join(resPath, "better_sqlite3.node") : null,
        resPath ? path.join(resPath, "app.asar.unpacked", "node_modules", "better-sqlite3", "build", "Release", "better_sqlite3.node") : null,
        resPath ? path.join(resPath, "app", "node_modules", "better-sqlite3", "build", "Release", "better_sqlite3.node") : null,
        path.join(moduleDir, "better_sqlite3.node"),
        path.join(moduleDir, "../better_sqlite3.node"),
        process.env.APP_ROOT ? path.join(process.env.APP_ROOT, "artifacts", "desktop-binaries", "better_sqlite3-win32-x64-v130.node") : null,
        path.join(process.cwd(), "artifacts", "desktop-binaries", "better_sqlite3-win32-x64-v130.node"),
      ].filter(Boolean) as string[];

      for (const cand of candidateBinaries) {
        if (existsSync(cand)) {
          try {
            const testDb = new BS(":memory:", { nativeBinding: cand });
            testDb.close();
            console.log(`[SQLite] Using native binary: ${cand}`);
            return class CustomBS extends BS {
              constructor(file: string, opts?: any) {
                super(file, { ...opts, nativeBinding: cand });
              }
            };
          } catch {}
        }
      }
      throw bindErr;
    }
  } catch (bsErr: any) {
    try {
      if ((nodeSqlite as any)?.DatabaseSync) {
        return (nodeSqlite as any).DatabaseSync;
      }
      return localRequire("node:sqlite").DatabaseSync;
    } catch (err) {
      console.error("Neither better-sqlite3 nor node:sqlite could be loaded:", bsErr?.message || bsErr, err);
      return null;
    }
  }
}

DatabaseSyncClass = initSqliteEngine();

class StatementWrapper {
  private stmt: any;
  private dbKey: string;
  private isWriteStmt: boolean;

  constructor(stmt: any, dbKey = "master", isWriteStmt = true) {
    this.stmt = stmt;
    this.dbKey = dbKey;
    this.isWriteStmt = isWriteStmt;
  }

  private cleanParams(params: any[]): any[] {
    return params.map(p => {
      if (p === undefined) return null;
      if (typeof p === "object" && p !== null && !(p instanceof Uint8Array) && !(p instanceof Buffer)) {
        // If it's a plain object, clone and sanitize keys
        const cleaned: Record<string, any> = {};
        for (const [k, v] of Object.entries(p)) {
          cleaned[k] = v === undefined ? null : v;
        }
        return cleaned;
      }
      return p;
    });
  }

  all(...params: any[]): any[] {
    return this.stmt.all(...this.cleanParams(params));
  }

  get(...params: any[]): any {
    return this.stmt.get(...this.cleanParams(params));
  }

  run(...params: any[]): { changes: number; lastInsertRowid: number } {
    const result = this.stmt.run(...this.cleanParams(params));
    const changes = result.changes ?? 0;
    if (this.isWriteStmt && changes > 0) {
      markPostgresDbDirty(this.dbKey);
    }
    return {
      changes,
      lastInsertRowid: Number(result.lastInsertRowid ?? 0)
    };
  }
}

class DatabaseWrapper {
  private db: any;
  private filename: string;
  private txDepth = 0;
  public readonly dbKey: string;

  constructor(filename: string, dbKey = "master") {
    if (!DatabaseSyncClass) {
      throw new Error("لم يتم العثور على محرك قاعدة البيانات SQLite (node:sqlite أو better-sqlite3). يرجى استخدام Node.js v22.5.0+ أو تثبيت better-sqlite3.");
    }
    this.filename = filename;
    this.dbKey = dbKey;
    try {
      this.db = new DatabaseSyncClass(filename);
    } catch (openErr: any) {
      const errMsg = String(openErr?.message || openErr).toLowerCase();
      if (errMsg.includes("malformed") || errMsg.includes("corrupt") || errMsg.includes("not a database") || errMsg.includes("disk i/o error")) {
        console.warn(`[SQLite Recovery] Database at ${filename} appears corrupted/malformed (${errMsg}). Quarantining and rebuilding fresh database...`);
        try {
          if (existsSync(filename)) renameSync(filename, `${filename}.${Date.now()}.corrupt`);
          if (existsSync(`${filename}-wal`)) unlinkSync(`${filename}-wal`);
          if (existsSync(`${filename}-shm`)) unlinkSync(`${filename}-shm`);
        } catch {}
        this.db = new DatabaseSyncClass(filename);
      } else {
        throw openErr;
      }
    }
    try {
      this.db.exec("PRAGMA busy_timeout = 15000;");
      this.db.exec("PRAGMA mmap_size = 0;");
    } catch {}
    try {
      ensure4WhatsAppConfigTable(this);
    } catch {}
  }

  prepare(sql: string) {
    const stmt = this.db.prepare(sql);
    const isWriteStmt = !/^\s*(SELECT|PRAGMA\s+(quick_check|table_info|index_list|foreign_key_list|database_list|data_version))/i.test(sql);
    return new StatementWrapper(stmt, this.dbKey, isWriteStmt);
  }

  exec(sql: string) {
    const res = this.db.exec(sql);
    if (!/^\s*(SELECT|PRAGMA|BEGIN|COMMIT|ROLLBACK)/i.test(sql)) {
      markPostgresDbDirty(this.dbKey);
    }
    return res;
  }

  pragma(sql: string) {
    return this.db.exec(`PRAGMA ${sql}`);
  }

  async backupToFile(destPath: string): Promise<void> {
    if (typeof this.db.backup === "function") {
      await this.db.backup(destPath);
      return;
    }
    try {
      const escaped = destPath.replace(/'/g, "''");
      try { if (existsSync(destPath)) unlinkSync(destPath); } catch {}
      this.db.exec(`VACUUM INTO '${escaped}'`);
      return;
    } catch {
      try {
        this.pragma("wal_checkpoint(TRUNCATE)");
      } catch {}
      copyFileSync(this.filename, destPath);
    }
  }

  transaction(fn: (...args: any[]) => any) {
    return (...args: any[]) => {
      const isOuter = this.txDepth === 0;
      const spName = `sp_${this.txDepth}`;
      if (isOuter) {
        this.db.exec("BEGIN TRANSACTION");
      } else {
        this.db.exec(`SAVEPOINT "${spName}"`);
      }
      this.txDepth++;
      try {
        const result = fn(...args);
        this.txDepth--;
        if (isOuter) {
          this.db.exec("COMMIT");
          markPostgresDbDirty(this.dbKey);
        } else {
          this.db.exec(`RELEASE SAVEPOINT "${spName}"`);
        }
        return result;
      } catch (error) {
        this.txDepth--;
        try {
          if (isOuter) {
            this.db.exec("ROLLBACK");
          } else {
            this.db.exec(`ROLLBACK TO SAVEPOINT "${spName}"`);
            this.db.exec(`RELEASE SAVEPOINT "${spName}"`);
          }
        } catch {}
        throw error;
      }
    };
  }

  close() {
    this.db.close();
  }
}

let dbPath = resolveLocalSqlitePath({ seedIfMissing: true });

try {
  mkdirSync(path.dirname(dbPath), { recursive: true });
} catch (mkdirErr: any) {
  console.warn(`[Database Setup] Cannot create directory for ${dbPath}: ${mkdirErr?.message}. Falling back to ./data/pos.db`);
  dbPath = path.resolve(process.cwd(), "data/pos.db");
  try {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  } catch (err) {
    console.error("[Database Setup] Critical: Failed to create fallback directory:", err);
  }
}

console.log(`[Database] Connected to SQLite database at: ${dbPath}`);

let dbInstance!: DatabaseWrapper;

function applySafePragmas(instance: DatabaseWrapper) {
  instance.pragma("busy_timeout = 30000");
  const targetMode = process.env.OMNIFLY_SQLITE_WAL === "0" ? "truncate" : "wal";
  try {
    const modeRow = instance.prepare("PRAGMA journal_mode").get() as Record<string, any> | undefined;
    const currentMode = modeRow ? String(Object.values(modeRow)[0] || "").toLowerCase() : "";
    if (currentMode === "wal" && targetMode !== "wal") {
      try { instance.pragma("wal_checkpoint(TRUNCATE)"); } catch {}
    }
    if (currentMode !== targetMode) {
      instance.pragma(`journal_mode = ${targetMode.toUpperCase()}`);
    }
  } catch {
    try { instance.pragma(`journal_mode = ${targetMode.toUpperCase()}`); } catch {}
  }
  instance.pragma("synchronous = NORMAL");
  if (targetMode === "wal") {
    instance.pragma("wal_autocheckpoint = 1000");
    instance.pragma("journal_size_limit = 67108864"); // Cap WAL size at 64MB
  }
  instance.pragma("cache_size = -64000"); // 64MB cache for performance
  instance.pragma("temp_store = MEMORY");
  instance.pragma("mmap_size = 0"); // Avoid container/restart mmap corruption
  instance.pragma("foreign_keys = ON");
}

function isIntegrityOk(instance: DatabaseWrapper): boolean {
  const rows = instance.prepare("PRAGMA quick_check").all() as Array<Record<string, any>>;
  if (!Array.isArray(rows) || rows.length === 0) return false;
  return rows.length === 1 && String(Object.values(rows[0])[0] || "").toLowerCase() === "ok";
}

try {
  dbInstance = new DatabaseWrapper(dbPath);
  applySafePragmas(dbInstance);
  try {
    dbInstance.pragma("wal_checkpoint(TRUNCATE)");
  } catch {}
  if (!isIntegrityOk(dbInstance)) {
    // Attempt automatic index rebuild first — fixes SQLITE_CORRUPT_INDEX without losing any data
    try {
      dbInstance.exec("REINDEX;");
      dbInstance.pragma("wal_checkpoint(TRUNCATE)");
    } catch {}
    if (!isIntegrityOk(dbInstance)) {
      throw new Error("Database integrity check failed after REINDEX");
    }
    console.warn("[Database] Repaired SQLite secondary index inconsistency via REINDEX.");
  }
} catch (err: any) {
  console.warn("SQLite startup check triggered recovery:", err?.message || err);
  const walPath = `${dbPath}-wal`;
  const shmPath = `${dbPath}-shm`;

  // First try flushing WAL + REINDEX cleanly before ever quarantining data
  let recoveredCleanly = false;
  if (dbInstance!) {
    try {
      try { dbInstance.pragma("wal_checkpoint(TRUNCATE)"); } catch {}
      try { dbInstance.exec("REINDEX;"); } catch {}
      if (isIntegrityOk(dbInstance)) {
        recoveredCleanly = true;
      }
    } catch {}
    if (!recoveredCleanly) {
      try {
        dbInstance.close();
      } catch {}
    }
  }

  if (
    !recoveredCleanly &&
    (err?.message?.includes("malformed") ||
      err?.code === "SQLITE_CORRUPT" ||
      err?.code === "SQLITE_CORRUPT_INDEX" ||
      err?.message?.includes("corrupt") ||
      err?.message?.includes("integrity check"))
  ) {
    // Move aside with timestamp (NEVER silently unlinkSync user database!)
    const stamp = Date.now();
    try {
      if (existsSync(dbPath)) {
        renameSync(dbPath, `${dbPath}.corrupt.${stamp}`);
      }
      if (existsSync(walPath)) {
        renameSync(walPath, `${walPath}.corrupt.${stamp}`);
      }
      if (existsSync(shmPath)) {
        renameSync(shmPath, `${shmPath}.corrupt.${stamp}`);
      }
      console.warn(`Backed up corrupt database files with stamp ${stamp} before reinitializing.`);
    } catch (e) {
      console.error("Failed to quarantine malformed db safely:", e);
    }
  }

  if (!recoveredCleanly) {
    dbInstance = new DatabaseWrapper(dbPath);
    applySafePragmas(dbInstance);
  }
}

export const masterDb = dbInstance;
export const activeDatabasePath = dbPath;
export function getActiveDatabasePath(): string {
  return dbPath;
}
export function getDbDir(): string {
  return path.dirname(dbPath);
}
export function createDatabaseInstance(filepath: string): DatabaseWrapper {
  return new DatabaseWrapper(filepath);
}
export function checkpointDatabase(targetDb?: DatabaseWrapper): void {
  const target = targetDb || masterDb;
  if (!target || isDbClosed) return;
  try {
    target.pragma("wal_checkpoint(TRUNCATE)");
  } catch {
    try {
      target.pragma("wal_checkpoint(PASSIVE)");
    } catch {}
  }
}

const tenantDbPool = new Map<number, DatabaseWrapper>();
const tenantSchemaInitializers: Array<() => void> = [];
const initializedTenantSchemas = new Set<number>();
const creatingTenants = new Set<number>();

export function registerTenantSchemaInitializer(fn: () => void): void {
  if (!tenantSchemaInitializers.includes(fn)) {
    tenantSchemaInitializers.push(fn);
  }
}

export function runRegisteredTenantSchemaInitializers(): void {
  for (const fn of tenantSchemaInitializers) {
    try {
      fn();
    } catch (err) {
      console.error("[TenantSchemaInit] Error running registered schema initializer:", err);
    }
  }
}

export function isLocalDesktopMode(): boolean {
  if (process.env.OMNIFLY_MODE === "local") return true;
  if (process.env.OMNIFLY_MODE === "cloud") return false;
  try {
    const row = masterDb.prepare("SELECT mode FROM sync_runtime_config WHERE id = 1").get() as { mode?: string } | undefined;
    return row?.mode === "local";
  } catch {
    return false;
  }
}

export function getEffectiveWorkspaceTenant(): {
  tenantId: number;
  tenantCode: string;
  localAliasCode: string;
  companyName: string;
  isBoundLocal: boolean;
} {
  const ctx = getTenantContext();
  if (!isLocalDesktopMode()) {
    const tid = ctx?.tenantId && ctx.tenantId > 0 ? ctx.tenantId : 1;
    try {
      const ct = masterDb
        .prepare("SELECT id, tenant_code, company_name FROM cloud_tenants WHERE id = ?")
        .get(tid) as { id?: number; tenant_code?: string; company_name?: string } | undefined;
      if (ct?.id) {
        return {
          tenantId: Number(ct.id),
          tenantCode: String(ct.tenant_code || (tid === 1 ? "OMNI-MAIN" : `TENANT-${tid}`)),
          localAliasCode: tid === 1 ? "OMNI-MAIN" : String(ct.tenant_code || ""),
          companyName: String(ct.company_name || ""),
          isBoundLocal: false,
        };
      }
    } catch {}
    return {
      tenantId: tid,
      tenantCode: tid === 1 ? "OMNI-MAIN" : `TENANT-${tid}`,
      localAliasCode: tid === 1 ? "OMNI-MAIN" : `TENANT-${tid}`,
      companyName: "",
      isBoundLocal: false,
    };
  }

  try {
    const cfg = masterDb
      .prepare("SELECT tenant_id, tenant_code, local_alias_code, company_name, is_bootstrapped FROM sync_runtime_config WHERE id = 1")
      .get() as any;
    if (cfg && cfg.is_bootstrapped && Number(cfg.tenant_id || 0) > 0) {
      return {
        tenantId: Number(cfg.tenant_id),
        tenantCode: String(cfg.tenant_code || "OMNI-MAIN"),
        localAliasCode: String(cfg.local_alias_code || "OMNI-MAIN"),
        companyName: String(cfg.company_name || ""),
        isBoundLocal: true,
      };
    }
  } catch {}

  try {
    const ct = masterDb
      .prepare("SELECT id, tenant_code, company_name FROM cloud_tenants WHERE id = 1")
      .get() as any;
    if (ct) {
      return {
        tenantId: 1,
        tenantCode: String(ct.tenant_code || "OMNI-MAIN"),
        localAliasCode: "OMNI-MAIN",
        companyName: String(ct.company_name || ""),
        isBoundLocal: false,
      };
    }
  } catch {}

  return {
    tenantId: 1,
    tenantCode: "OMNI-MAIN",
    localAliasCode: "OMNI-MAIN",
    companyName: "",
    isBoundLocal: false,
  };
}

export function getTenantDbPath(tenantId: number): string {
  return getTenantSqlitePath(getDbDir(), tenantId);
}

export function getTenantDb(tenantId: number, forceIsolated = false): DatabaseWrapper {
  if (!tenantId || tenantId <= 1 || (!forceIsolated && isLocalDesktopMode())) {
    return masterDb;
  }
  const cached = tenantDbPool.get(tenantId);
  if (cached) return cached;

  const tPath = getTenantDbPath(tenantId);
  const alreadyExisted = existsSync(tPath);
  mkdirSync(path.dirname(tPath), { recursive: true });
  const tKey = `tenant_${tenantId}`;
  const tDb = new DatabaseWrapper(tPath, tKey);
  applySafePragmas(tDb);
  tenantDbPool.set(tenantId, tDb);
  registerDbSnapshotSource(tKey, tPath, (dest) => tDb.backupToFile(dest));
  if (!creatingTenants.has(tenantId) && !initializedTenantSchemas.has(tenantId)) {
    initializedTenantSchemas.add(tenantId);
    runWithTenant(tenantId, () => {
      if (!alreadyExisted) {
        initSchema();
        runMigrations();
        ensureDefaultAccountingChart();
      }
      ensure4WhatsAppConfigTable(tDb);
      ensureTravelHotelsColumns();
      ensureTravelBusBookingsColumns();
      ensureTravelVisasColumns();
      ensureTravelEmbassiesTable();
      ensureLanTablesInitialized();
      fixTravelForeignKeys();
      ensureTravelHotelsColumns();
      ensureTravelVisasColumns();
      runMultiBranchMigrations(tDb);
      if (!alreadyExisted) {
        initHybridCoreTables(tDb, path.dirname(tPath), tenantId);
      }
      runRegisteredTenantSchemaInitializers();
      ensureSyncMetadataAndTriggers(tDb, tenantId, true);
    }, { forceIsolated: true });
  }
  return tDb;
}

export function getActiveDb(): DatabaseWrapper {
  const ctx = getTenantContext();
  const tenantId = ctx?.tenantId && ctx.tenantId > 0 ? ctx.tenantId : 1;
  if (tenantId <= 1 || (!ctx?.forceIsolated && isLocalDesktopMode())) {
    return masterDb;
  }
  return getTenantDb(tenantId, Boolean(ctx?.forceIsolated));
}

export const db: DatabaseWrapper = new Proxy(dbInstance, {
  get(_target, prop) {
    const active = getActiveDb() as any;
    const val = active[prop];
    if (typeof val === "function") {
      return val.bind(active);
    }
    return val;
  }
});

export function createSafeDatabaseBackup(label = "pre-sync", targetDbPath = dbPath): string | null {
  try {
    if (!existsSync(targetDbPath)) return null;
    const backupDir = path.join(path.dirname(targetDbPath), "sync-backups");
    mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dest = path.join(backupDir, `pos-${label}-${stamp}.db`);
    let createdAtomic = false;
    if (path.resolve(targetDbPath) === path.resolve(dbPath)) {
      try {
        const escaped = dest.replace(/'/g, "''");
        if (existsSync(dest)) unlinkSync(dest);
        masterDb.exec(`VACUUM INTO '${escaped}'`);
        createdAtomic = true;
      } catch {}
    }
    if (!createdAtomic) {
      try {
        masterDb.pragma("wal_checkpoint(TRUNCATE)");
      } catch {
        try { masterDb.pragma("wal_checkpoint(PASSIVE)"); } catch {}
      }
      copyFileSync(targetDbPath, dest);
    }
    // Keep last 8 sync backups to bound disk usage
    const files = readdirSync(backupDir)
      .filter((f) => f.endsWith(".db"))
      .sort();
    while (files.length > 8) {
      const oldest = files.shift();
      if (oldest) {
        try { unlinkSync(path.join(backupDir, oldest)); } catch {}
      }
    }
    return dest;
  } catch (e) {
    console.warn("[HybridSync] Backup snapshot warning:", (e as any)?.message);
    return null;
  }
}

let isDbClosed = false;
let seedTimer: ReturnType<typeof setTimeout> | null = null;
let startupBackupTimer: ReturnType<typeof setTimeout> | null = null;
let maintenanceTimer: ReturnType<typeof setInterval> | null = null;
let walCheckpointTimer: ReturnType<typeof setInterval> | null = null;

export function runDatabaseMaintenance(targetDb = masterDb): void {
  if (!targetDb || isDbClosed) return;
  try {
    targetDb.pragma("wal_checkpoint(PASSIVE)");
    targetDb.exec(`
      DELETE FROM sync_change_log WHERE synced = 1 AND created_at < datetime('now', '-14 days');
      DELETE FROM sync_applied_ops WHERE applied_at < datetime('now', '-30 days');
      DELETE FROM sync_logs WHERE created_at < datetime('now', '-30 days');
      DELETE FROM user_tokens WHERE expires_at IS NOT NULL AND expires_at < datetime('now');
    `);
    try {
      targetDb.exec(`DELETE FROM erp_sessions WHERE expires_at IS NOT NULL AND expires_at < datetime('now')`);
    } catch {}
    // In standalone offline local mode (never bound to a cloud server), cap sync_change_log so 1+ year usage never bloats DB
    try {
      const cfg = targetDb.prepare("SELECT mode, is_bootstrapped, cloud_server_url FROM sync_runtime_config WHERE id = 1").get() as any;
      if (cfg && cfg.mode === "local" && !cfg.is_bootstrapped && !String(cfg.cloud_server_url || "").trim()) {
        const countRow = targetDb.prepare("SELECT COUNT(*) as c FROM sync_change_log").get() as any;
        if ((countRow?.c || 0) > 2500) {
          targetDb.exec(`
            DELETE FROM sync_change_log
            WHERE seq NOT IN (SELECT seq FROM sync_change_log ORDER BY seq DESC LIMIT 2000)
          `);
        }
      }
    } catch {}
    targetDb.pragma("optimize");
  } catch {}
}

export function closeDatabaseSafely(): void {
  isDbClosed = true;
  if (seedTimer) {
    clearTimeout(seedTimer);
    seedTimer = null;
  }
  if (startupBackupTimer) {
    clearTimeout(startupBackupTimer);
    startupBackupTimer = null;
  }
  if (maintenanceTimer) {
    clearInterval(maintenanceTimer);
    maintenanceTimer = null;
  }
  if (walCheckpointTimer) {
    clearInterval(walCheckpointTimer);
    walCheckpointTimer = null;
  }
  for (const [, tDb] of tenantDbPool.entries()) {
    try { tDb.pragma("wal_checkpoint(TRUNCATE)"); } catch {}
    try { tDb.close(); } catch {}
  }
  tenantDbPool.clear();
  try {
    dbInstance.pragma("wal_checkpoint(TRUNCATE)");
  } catch {}
  try {
    dbInstance.close();
  } catch {}
}

export function resetEntireDatabase(): { success: boolean; message: string; deletedCounts: Record<string, number> } {
  const tablesToClear = [
    "order_items", "orders", "return_items", "returns",
    "sales_installments", "pos_draft_items", "pos_drafts",
    "quote_items", "quotes", "table_order_items", "table_orders", "reservations",
    "purchase_items", "purchase_invoices", "purchase_return_items", "purchase_returns", "purchase_order_items", "purchase_orders",
    "vouchers", "safe_transactions", "inter_account_transfers", "journal_entry_lines", "journal_entries",
    "expenses", "cash_drawer_logs", "cash_transfers", "bank_reconciliations", "shifts",
    "passengers", "travel_groups", "travel_visas", "travel_bus_bookings", "travel_hotel_bookings", "travel_flight_tickets",
    "travel_invoice_items", "travel_invoices", "travel_quotation_items", "travel_quotations", "travel_tasks", "travel_suppliers",
    "travel_insurance", "travel_transport", "travel_documents", "travel_approvals", "travel_bsp_reconciliation",
    "products", "product_categories", "product_units", "product_batches", "stock_adjustments", "stocktake_records", "price_tiers",
    "customers", "suppliers", "customer_points", "point_transactions",
    "notifications", "whatsapp_logs", "audit_logs", "activity_logs", "chat_messages"
  ];

  const deletedCounts: Record<string, number> = {};

  db.exec("PRAGMA foreign_keys = OFF;");
  
  for (const table of tablesToClear) {
    try {
      const count = (db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as any)?.c || 0;
      db.exec(`DELETE FROM ${table};`);
      deletedCounts[table] = count;
      try {
        db.exec(`DELETE FROM sqlite_sequence WHERE name='${table}';`);
      } catch (e) {}
    } catch (e) {
      // Table might not exist in some versions, ignore
    }
  }

  // Reset safes balance to zero
  try {
    db.exec("UPDATE safes SET balance = 0;");
  } catch (e) {}

  // Reseed clean default products, categories and basic settings if empty
  try {
    const catCheck = (db.prepare("SELECT COUNT(*) as c FROM product_categories").get() as any)?.c || 0;
    if (catCheck === 0) {
      db.prepare("INSERT INTO product_categories (name, icon) VALUES ('خدمات السفر والسياحة', 'Plane')").run();
      db.prepare("INSERT INTO product_categories (name, icon) VALUES ('خدمات الحج والعمرة', 'Building')").run();
      db.prepare("INSERT INTO product_categories (name, icon) VALUES ('تأشيرات وإقامات', 'FileText')").run();
    }
  } catch (e) {}

  // Ensure developer & admin users remain with full access
  try {
    const devHash = hashPassword("dev123");
    const adminHash = hashPassword("admin123");
    db.prepare(`INSERT OR REPLACE INTO users (id, username, password_hash, name, role, active, can_discount, perm_create_invoice, perm_edit_invoice, perm_cancel_invoice, perm_return, perm_view_prices, perm_view_profits, perm_edit_stock, perm_stocktake, perm_edit_entries, perm_close_periods, perm_view_salaries) 
      VALUES (1, 'admin', ?, 'مدير عام الشركة', 'admin', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1)`).run(adminHash);
    db.prepare(`INSERT OR REPLACE INTO users (id, username, password_hash, name, role, active, can_discount, perm_create_invoice, perm_edit_invoice, perm_cancel_invoice, perm_return, perm_view_prices, perm_view_profits, perm_edit_stock, perm_stocktake, perm_edit_entries, perm_close_periods, perm_view_salaries) 
      VALUES (2, 'developer', ?, 'مطور النظام', 'developer', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1)`).run(devHash);
  } catch (e) {}

  db.exec("PRAGMA foreign_keys = ON;");

  return {
    success: true,
    message: "تم تصفير ومحو كافة بيانات وسجلات قاعدة البيانات بنجاح، وتهيئة النظام كنسخة جديدة ونظيفة بالكامل.",
    deletedCounts
  };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!password || !stored) return false;
  if (!stored.includes(":")) {
    return password === stored;
  }
  try {
    const [salt, storedHash] = stored.split(":");
    if (!salt || !storedHash) return password === stored;
    const hash = scryptSync(password, salt, 64);
    const storedBuf = Buffer.from(storedHash, "hex");
    if (hash.length !== storedBuf.length) return false;
    return timingSafeEqual(hash, storedBuf);
  } catch (e) {
    return password === stored;
  }
}

export interface SessionRecord {
  userId: number;
  tenantId: number;
  username?: string;
  expiresAtMs?: number;
}

export const sessions = new Map<string, SessionRecord>();
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function createSession(
  userId: number,
  tenantId = 1,
  username?: string,
  ttlMs: number = DEFAULT_SESSION_TTL_MS
): string {
  const token = randomBytes(32).toString("hex");
  const cleanTenantId = tenantId > 0 ? tenantId : 1;
  const expiresAtMs = Date.now() + Math.max(1000, ttlMs);
  const expiresAtIso = new Date(expiresAtMs).toISOString().replace("T", " ").slice(0, 19);
  sessions.set(token, { userId, tenantId: cleanTenantId, username, expiresAtMs });
  try {
    masterDb
      .prepare(
        "INSERT OR REPLACE INTO user_tokens (token, user_id, tenant_id, created_at, expires_at) VALUES (?, ?, ?, datetime('now'), ?)"
      )
      .run(token, userId, cleanTenantId, expiresAtIso);
  } catch (e) {
    try {
      masterDb
        .prepare("INSERT OR REPLACE INTO user_tokens (token, user_id, created_at, expires_at) VALUES (?, ?, datetime('now'), ?)")
        .run(token, userId, expiresAtIso);
    } catch {
      try {
        masterDb.prepare("INSERT OR REPLACE INTO user_tokens (token, user_id, created_at) VALUES (?, ?, datetime('now'))").run(token, userId);
      } catch {}
    }
  }
  return token;
}

export function getSessionInfo(token: string): SessionRecord | undefined {
  if (!token) return undefined;
  const cached = sessions.get(token);
  if (cached) {
    if (cached.expiresAtMs && cached.expiresAtMs <= Date.now()) {
      deleteSession(token);
      return undefined;
    }
    try {
      const dbRow = masterDb
        .prepare("SELECT expires_at FROM user_tokens WHERE token = ?")
        .get(token) as { expires_at?: string | null } | undefined;
      if (dbRow === undefined) {
        sessions.delete(token);
        return undefined;
      }
      if (dbRow?.expires_at) {
        const expStr = String(dbRow.expires_at).includes("T") ? dbRow.expires_at : dbRow.expires_at.replace(" ", "T") + "Z";
        const expMs = Date.parse(expStr);
        if (!Number.isNaN(expMs) && expMs <= Date.now()) {
          deleteSession(token);
          return undefined;
        }
      }
    } catch {}
    return cached;
  }
  try {
    const row = masterDb
      .prepare(
        `SELECT ut.user_id, COALESCE(ut.tenant_id, u.tenant_id, 1) as tenant_id, ut.expires_at, u.username
         FROM user_tokens ut
         LEFT JOIN users u ON u.id = ut.user_id
         WHERE ut.token = ?`
      )
      .get(token) as { user_id: number; tenant_id?: number; expires_at?: string | null; username?: string } | undefined;
    if (row && row.user_id) {
      let expiresAtMs: number | undefined;
      if (row.expires_at) {
        const expStr = String(row.expires_at).includes("T") ? row.expires_at : String(row.expires_at).replace(" ", "T") + "Z";
        const parsed = Date.parse(expStr);
        if (!Number.isNaN(parsed)) {
          if (parsed <= Date.now()) {
            deleteSession(token);
            return undefined;
          }
          expiresAtMs = parsed;
        }
      }
      const rec: SessionRecord = {
        userId: row.user_id,
        tenantId: row.tenant_id || 1,
        username: row.username || undefined,
        expiresAtMs,
      };
      sessions.set(token, rec);
      return rec;
    }
  } catch (e) {}
  return undefined;
}

export function getSessionUser(token: string): number | undefined {
  return getSessionInfo(token)?.userId;
}

export function deleteSession(token: string): void {
  sessions.delete(token);
  try {
    masterDb.prepare("DELETE FROM user_tokens WHERE token = ?").run(token);
  } catch (e) {}
}

export function revokeTenantSessions(tenantId: number): number {
  let removed = 0;
  for (const [token, rec] of Array.from(sessions.entries())) {
    if (rec.tenantId === tenantId && rec.username?.toLowerCase() !== "developer") {
      sessions.delete(token);
      removed += 1;
    }
  }
  try {
    const info = masterDb
      .prepare(
        "DELETE FROM user_tokens WHERE COALESCE(tenant_id, 1) = ? AND user_id NOT IN (SELECT id FROM users WHERE LOWER(username) = 'developer' OR role = 'developer')"
      )
      .run(tenantId);
    removed = Math.max(removed, Number(info?.changes || 0));
  } catch {}
  return removed;
}

export function revokeUserSessions(tenantId: number, username: string, masterUserId?: number): void {
  const cleanUser = String(username || "").trim().toLowerCase();
  for (const [token, rec] of Array.from(sessions.entries())) {
    const matchName = cleanUser && rec.username?.toLowerCase() === cleanUser;
    const matchId = masterUserId && rec.userId === masterUserId;
    if (rec.tenantId === tenantId && (matchName || matchId)) {
      sessions.delete(token);
    }
  }
  try {
    if (masterUserId) {
      masterDb.prepare("DELETE FROM user_tokens WHERE user_id = ? AND COALESCE(tenant_id, 1) = ?").run(masterUserId, tenantId);
    } else if (cleanUser) {
      masterDb
        .prepare(
          "DELETE FROM user_tokens WHERE COALESCE(tenant_id, 1) = ? AND user_id IN (SELECT id FROM users WHERE LOWER(TRIM(username)) = ?)"
        )
        .run(tenantId, cleanUser);
    }
  } catch {}
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_tokens (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS erp_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      device_name TEXT,
      login_time DATETIME,
      logout_time DATETIME,
      status TEXT DEFAULT 'نشط',
      branch_id INTEGER DEFAULT 1,
      language TEXT DEFAULT 'عربي'
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'cashier',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      color TEXT,
      cost REAL DEFAULT 0.0,
      revenue REAL DEFAULT 0.0
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number INTEGER UNIQUE NOT NULL,
      name TEXT NOT NULL,
      price REAL NOT NULL,
      cost REAL,
      barcode TEXT,
      category_id INTEGER REFERENCES categories(id),
      active INTEGER NOT NULL DEFAULT 1,
      stock INTEGER,
      is_sellable INTEGER NOT NULL DEFAULT 1,
      show_in_pos INTEGER NOT NULL DEFAULT 1,
      item_type TEXT NOT NULL DEFAULT 'sellable'
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      tax REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'cash',
      cash_amount REAL,
      card_amount REAL,
      customer_id INTEGER REFERENCES customers(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      note TEXT,
      order_type TEXT NOT NULL DEFAULT 'dine-in',
      table_number TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      total REAL NOT NULL,
      category_id INTEGER REFERENCES categories(id),
      category_name TEXT
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS receipt_copy_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      copy_number INTEGER NOT NULL,
      label TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS department_print_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
      printer_name TEXT,
      copies INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      print_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS print_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      invoice_number TEXT NOT NULL,
      receipt_type TEXT NOT NULL,
      department_name TEXT,
      printer_name TEXT,
      printed_at TEXT NOT NULL DEFAULT (datetime('now')),
      user_id INTEGER NOT NULL,
      user_name TEXT,
      copies INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'success',
      reprint_reason TEXT,
      reprint_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS printer_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      paper_width INTEGER NOT NULL DEFAULT 80,
      left_margin REAL NOT NULL DEFAULT 1.5,
      right_margin REAL NOT NULL DEFAULT 1.5,
      top_margin REAL NOT NULL DEFAULT 1,
      bottom_margin REAL NOT NULL DEFAULT 1,
      font_size INTEGER NOT NULL DEFAULT 10,
      line_spacing REAL NOT NULL DEFAULT 2,
      characters_per_line INTEGER NOT NULL DEFAULT 48
    );

    CREATE TABLE IF NOT EXISTS document_print_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      company_name TEXT DEFAULT 'OmniSystem Pro',
      company_subtitle TEXT DEFAULT 'نظام نقاط البيع وإدارة الموارد',
      logo_url TEXT DEFAULT '/omnisystem-logo.png',
      customer_header_text TEXT DEFAULT 'كشف حساب عميل معتمد',
      customer_footer_text TEXT DEFAULT 'شكراً لتعاملكم معنا - يُرجى مراجعة الحسابات خلال 15 يوماً',
      employee_header_text TEXT DEFAULT 'كشف حساب ومسير رواتب موظف',
      employee_footer_text TEXT DEFAULT 'إدارة الموارد البشرية - التوقيع والاعتماد',
      voucher_receipt_title TEXT DEFAULT 'سند قبض',
      voucher_payment_title TEXT DEFAULT 'سند صرف',
      voucher_footer_text TEXT DEFAULT 'المحاسب _______ المدير _______ المستلم _______',
      report_header_text TEXT DEFAULT 'تقرير عام شامل',
      report_footer_text TEXT DEFAULT 'طبع بواسطة نظام OmniSystem Pro',
      accent_color TEXT DEFAULT '#2563eb'
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      type TEXT NOT NULL, -- 'in', 'out', 'adjustment'
      quantity REAL NOT NULL,
      previous_stock REAL NOT NULL,
      new_stock REAL NOT NULL,
      reason TEXT,
      reference_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      user_id INTEGER,
      user_name TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      budget REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS hr_employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_number TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      position TEXT,
      department_id INTEGER REFERENCES hr_departments(id),
      basic_salary REAL NOT NULL DEFAULT 0,
      hire_date TEXT,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS hr_salaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      basic_salary REAL NOT NULL DEFAULT 0,
      bonuses REAL NOT NULL DEFAULT 0,
      deductions REAL NOT NULL DEFAULT 0,
      net_salary REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      payment_date TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS hr_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      check_in TEXT,
      check_out TEXT,
      status TEXT NOT NULL DEFAULT 'present',
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_loans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
      amount REAL NOT NULL DEFAULT 0,
      type TEXT NOT NULL DEFAULT 'loan', -- 'loan' or 'temporary'
      request_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', -- 'pending', 'approved', 'rejected'
      repayment_terms TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_tools (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      serial_number TEXT UNIQUE,
      quantity INTEGER NOT NULL DEFAULT 1,
      available_qty INTEGER NOT NULL DEFAULT 1,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_tools_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tool_id INTEGER NOT NULL REFERENCES hr_tools(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
      type TEXT NOT NULL, -- 'out' or 'in'
      quantity INTEGER NOT NULL DEFAULT 1,
      date TEXT NOT NULL,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_entitlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
      type TEXT NOT NULL, -- 'daily' or 'monthly'
      amount REAL NOT NULL DEFAULT 0,
      date TEXT NOT NULL,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_leaves (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      type TEXT NOT NULL, -- 'sick', 'annual', 'unpaid'
      status TEXT NOT NULL DEFAULT 'approved',
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_custodies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
      item_name TEXT NOT NULL,
      received_date TEXT NOT NULL,
      returned_date TEXT,
      status TEXT NOT NULL DEFAULT 'held', -- 'held' or 'returned'
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_penalties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
      violation_name TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      date TEXT NOT NULL,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_overtime (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
      hours REAL NOT NULL DEFAULT 0,
      rate REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      date TEXT NOT NULL,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS hr_temp_employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      position TEXT,
      daily_rate REAL NOT NULL DEFAULT 0,
      hire_date TEXT,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS hr_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER REFERENCES hr_departments(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      content TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_number TEXT UNIQUE NOT NULL,
      invoice_number TEXT NOT NULL,
      order_id INTEGER,
      reason TEXT,
      total_refund REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'cash',
      customer_id INTEGER REFERENCES customers(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS return_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_id INTEGER NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meal_deductions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES hr_employees(id),
      employee_name TEXT NOT NULL,
      employee_number TEXT NOT NULL,
      order_id INTEGER REFERENCES orders(id),
      invoice_number TEXT,
      amount REAL NOT NULL DEFAULT 0,
      cashier_id INTEGER NOT NULL REFERENCES users(id),
      cashier_name TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_number TEXT UNIQUE NOT NULL,
      type TEXT NOT NULL, -- 'receipt' or 'payment'
      party_type TEXT NOT NULL, -- 'employee' or 'customer'
      party_id INTEGER NOT NULL,
      party_name TEXT NOT NULL,
      amount REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'دينار',
      received_from TEXT,
      payment_against TEXT,
      payment_method TEXT NOT NULL DEFAULT 'cash',
      amount_text TEXT,
      notes TEXT,
      header_title TEXT DEFAULT 'مخابز الشام للخبز العربي',
      header_subtitle TEXT DEFAULT 'Maamil Al Sham',
      logo_url TEXT DEFAULT '/omnisystem-logo.png',
      accent_color TEXT DEFAULT '#ef4444',
      bottom_text TEXT DEFAULT 'جودة الخبز ... سر ثقة عملائنا',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS manual_ledger_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_type TEXT NOT NULL, -- 'employee' or 'customer'
      party_id INTEGER NOT NULL,
      entry_date TEXT NOT NULL,
      description TEXT NOT NULL,
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      address TEXT,
      phone TEXT,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER REFERENCES branches(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      location TEXT,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS warehouse_stocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      stock REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      address TEXT,
      rating INTEGER NOT NULL DEFAULT 5,
      balance REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_number TEXT UNIQUE NOT NULL,
      supplier_id INTEGER REFERENCES suppliers(id),
      status TEXT NOT NULL DEFAULT 'pending', -- pending, received, cancelled
      total REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cash_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      user_name TEXT NOT NULL,
      start_time TEXT NOT NULL DEFAULT (datetime('now')),
      end_time TEXT,
      starting_cash REAL NOT NULL DEFAULT 0,
      cash_sales REAL NOT NULL DEFAULT 0,
      card_sales REAL NOT NULL DEFAULT 0,
      withdrawals REAL NOT NULL DEFAULT 0,
      deposits REAL NOT NULL DEFAULT 0,
      actual_cash REAL,
      difference REAL,
      status TEXT NOT NULL DEFAULT 'open', -- open, closed
      safe_id INTEGER REFERENCES safes(id),
      branch_id INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS restaurant_tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_number TEXT UNIQUE NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 4,
      status TEXT NOT NULL DEFAULT 'available', -- available, occupied, reserved
      section TEXT DEFAULT 'الرئيسية',
      current_order_id INTEGER REFERENCES orders(id)
    );

    CREATE TABLE IF NOT EXISTS product_recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      ingredient_name TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      unit TEXT NOT NULL DEFAULT 'جم'
    );

    CREATE TABLE IF NOT EXISTS product_modifiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      price REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL, -- كهرباء، ماء، إيجار، مرتبات، تشغيل
      amount REAL NOT NULL,
      expense_date TEXT NOT NULL DEFAULT (date('now')),
      notes TEXT,
      user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS licenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      license_key TEXT UNIQUE NOT NULL,
      client_name TEXT NOT NULL,
      devices_limit INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS license_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      license_id INTEGER REFERENCES licenses(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      device_name TEXT,
      authorized_by TEXT DEFAULT 'مطور النظام',
      status TEXT DEFAULT 'authorized',
      registered_at TEXT,
      last_active TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(license_id, device_id)
    );

    CREATE TABLE IF NOT EXISTS safes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      balance REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'ريال',
      notes TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      user_name TEXT,
      action TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- DOUBLE ENTRY ACCOUNTING TABLES
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL, -- 'asset', 'liability', 'equity', 'revenue', 'expense', 'cogs', 'wastage'
      parent_code TEXT,
      balance REAL NOT NULL DEFAULT 0.0,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_number TEXT UNIQUE NOT NULL,
      entry_date TEXT NOT NULL DEFAULT (date('now')),
      description TEXT NOT NULL,
      source_type TEXT, -- 'sale', 'return', 'purchase', 'expense', 'voucher', 'shift_difference'
      source_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS journal_entry_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      journal_entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      debit REAL NOT NULL DEFAULT 0.0,
      credit REAL NOT NULL DEFAULT 0.0,
      description TEXT
    );
    -- PROCUREMENT & PURCHASING SYSTEM TABLES
    CREATE TABLE IF NOT EXISTS purchase_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pr_number TEXT UNIQUE NOT NULL,
      requester_name TEXT NOT NULL,
      department TEXT,
      branch_id INTEGER DEFAULT 1,
      warehouse_id INTEGER DEFAULT 1,
      request_date TEXT NOT NULL,
      need_date TEXT,
      priority TEXT DEFAULT 'عادي', -- 'عادي', 'عالي', 'عاجل جداً'
      reason TEXT,
      status TEXT DEFAULT 'pending_approval', -- 'draft', 'review', 'pending_approval', 'approved', 'rejected', 'converted_to_po', 'completed', 'cancelled'
      approved_by TEXT,
      approval_date TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS purchase_request_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pr_id INTEGER NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit TEXT DEFAULT 'كجم',
      requested_qty REAL NOT NULL,
      need_date TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS purchase_rfqs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rfq_number TEXT UNIQUE NOT NULL,
      pr_id INTEGER REFERENCES purchase_requests(id),
      item_name TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit TEXT DEFAULT 'كجم',
      supplier_id INTEGER REFERENCES suppliers(id),
      supplier_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      lead_time_days INTEGER DEFAULT 1,
      total_price REAL NOT NULL,
      quality_rating REAL DEFAULT 5.0,
      payment_terms TEXT DEFAULT 'نقداً',
      min_order_qty REAL DEFAULT 1,
      return_rate_percent REAL DEFAULT 0,
      on_time_delivery_percent REAL DEFAULT 100,
      status TEXT DEFAULT 'pending', -- 'pending', 'accepted', 'rejected'
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS goods_receipt_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grn_number TEXT UNIQUE NOT NULL,
      po_id INTEGER REFERENCES purchase_orders(id),
      supplier_id INTEGER REFERENCES suppliers(id),
      supplier_name TEXT NOT NULL,
      branch_id INTEGER DEFAULT 1,
      warehouse_id INTEGER DEFAULT 1,
      received_date TEXT NOT NULL,
      delivery_note_ref TEXT,
      received_by TEXT NOT NULL,
      qc_passed INTEGER DEFAULT 1,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS goods_receipt_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grn_id INTEGER NOT NULL REFERENCES goods_receipt_notes(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id),
      product_name TEXT NOT NULL,
      ordered_qty REAL NOT NULL,
      received_qty REAL NOT NULL,
      accepted_qty REAL NOT NULL,
      rejected_qty REAL DEFAULT 0,
      rejection_reason TEXT,
      temperature REAL,
      expiry_date TEXT,
      batch_number TEXT,
      quality_status TEXT DEFAULT 'مطابق'
    );

    CREATE TABLE IF NOT EXISTS purchase_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT UNIQUE NOT NULL,
      supplier_invoice_ref TEXT,
      po_id INTEGER REFERENCES purchase_orders(id),
      grn_id INTEGER REFERENCES goods_receipt_notes(id),
      supplier_id INTEGER REFERENCES suppliers(id),
      supplier_name TEXT NOT NULL,
      branch_id INTEGER DEFAULT 1,
      warehouse_id INTEGER DEFAULT 1,
      invoice_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL DEFAULT 0,
      tax REAL DEFAULT 0,
      shipping_cost REAL DEFAULT 0,
      additional_expenses REAL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      paid_amount REAL DEFAULT 0,
      remaining_amount REAL DEFAULT 0,
      payment_status TEXT DEFAULT 'unpaid', -- 'unpaid', 'partially_paid', 'paid'
      payment_method TEXT DEFAULT 'credit',
      is_direct_purchase INTEGER DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS purchase_invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit TEXT DEFAULT 'كجم',
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      discount REAL DEFAULT 0,
      tax REAL DEFAULT 0,
      total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS supplier_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_number TEXT UNIQUE NOT NULL,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      supplier_name TEXT NOT NULL,
      invoice_id INTEGER REFERENCES purchase_invoices(id),
      payment_date TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'cash', -- 'cash', 'bank_transfer', 'check', 'earned_discount', 'settlement'
      check_number TEXT,
      bank_name TEXT,
      reference_number TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS supplier_contracts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contract_number TEXT UNIQUE NOT NULL,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      supplier_name TEXT NOT NULL,
      title TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      agreed_amount REAL DEFAULT 0,
      payment_terms TEXT,
      status TEXT DEFAULT 'active', -- 'active', 'expired', 'terminated'
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS supplier_evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      supplier_name TEXT NOT NULL,
      evaluation_date TEXT NOT NULL,
      price_score REAL DEFAULT 5,
      quality_score REAL DEFAULT 5,
      delivery_score REAL DEFAULT 5,
      return_score REAL DEFAULT 5,
      overall_rating REAL DEFAULT 5,
      evaluator_name TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS procurement_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      tier1_limit REAL DEFAULT 500000, -- Manager branch
      tier2_limit REAL DEFAULT 2000000, -- System Manager
      auto_reorder_enabled INTEGER DEFAULT 1,
      default_tax_rate REAL DEFAULT 15,
      default_payment_terms TEXT DEFAULT '30 يوم'
    );

    CREATE TABLE IF NOT EXISTS stock_waste_records (
      id TEXT PRIMARY KEY,
      waste_number TEXT UNIQUE NOT NULL,
      warehouse_name TEXT DEFAULT 'المخزن الرئيسي',
      product_name TEXT NOT NULL,
      product_id INTEGER REFERENCES products(id),
      quantity REAL NOT NULL DEFAULT 1,
      unit TEXT DEFAULT 'حبة',
      unit_cost REAL DEFAULT 0,
      total_cost REAL DEFAULT 0,
      reason TEXT,
      notes TEXT,
      waste_date TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      status TEXT DEFAULT 'approved',
      cancelled_at TEXT,
      cancelled_by TEXT,
      cancel_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS stock_issue_vouchers (
      id TEXT PRIMARY KEY,
      voucher_number TEXT UNIQUE NOT NULL,
      warehouse_name TEXT DEFAULT 'المخزن الرئيسي',
      issue_type TEXT,
      recipient TEXT,
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      status TEXT DEFAULT 'approved',
      cancelled_at TEXT,
      cancelled_by TEXT,
      cancel_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS stock_return_vouchers (
      id TEXT PRIMARY KEY,
      voucher_number TEXT UNIQUE NOT NULL,
      warehouse_name TEXT DEFAULT 'المخزن الرئيسي',
      return_type TEXT,
      supplier_name TEXT,
      reason TEXT,
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      status TEXT DEFAULT 'approved',
      cancelled_at TEXT,
      cancelled_by TEXT,
      cancel_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS stock_transfers (
      id TEXT PRIMARY KEY,
      transfer_number TEXT UNIQUE NOT NULL,
      from_warehouse TEXT,
      to_warehouse TEXT,
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      status TEXT DEFAULT 'approved',
      cancelled_at TEXT,
      cancelled_by TEXT,
      cancel_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS stocktakes (
      id TEXT PRIMARY KEY,
      stocktake_number TEXT UNIQUE NOT NULL,
      warehouse_name TEXT DEFAULT 'المخزن الرئيسي',
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      status TEXT DEFAULT 'approved',
      cancelled_at TEXT,
      cancelled_by TEXT,
      cancel_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS stock_receipt_vouchers (
      id TEXT PRIMARY KEY,
      voucher_number TEXT UNIQUE NOT NULL,
      warehouse_name TEXT DEFAULT 'المخزن الرئيسي',
      receipt_type TEXT,
      supplier_name TEXT,
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      status TEXT DEFAULT 'approved',
      cancelled_at TEXT,
      cancelled_by TEXT,
      cancel_reason TEXT
    );
  `);
}

export function logAudit(
  userId: number,
  userName: string,
  action: string,
  details: string,
  device?: string,
  ip?: string,
  oldData?: string,
  newData?: string,
  reason?: string
) {
  try {
    db.prepare(`
      INSERT INTO audit_logs (user_id, user_name, action, details, device, ip, old_data, new_data, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId ?? null,
      userName ?? "system",
      action,
      details,
      device ?? null,
      ip ?? null,
      oldData ?? null,
      newData ?? null,
      reason ?? null
    );
  } catch (err) {
    try {
      db.prepare("INSERT INTO audit_logs (user_id, user_name, action, details) VALUES (?,?,?,?)")
        .run(userId ?? null, userName ?? "system", action, details);
    } catch {}
  }
}

function runMigrations() {
  // Audit log columns
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN device TEXT"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN ip TEXT"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN old_data TEXT"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN new_data TEXT"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN reason TEXT"); } catch {}

  // User details and granular permissions columns
  try { db.exec("ALTER TABLE users ADD COLUMN employee_id INTEGER REFERENCES hr_employees(id)"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN branch_id INTEGER REFERENCES branches(id)"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_create_invoice INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_edit_invoice INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_cancel_invoice INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_return INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_view_prices INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_view_profits INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_edit_stock INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_stocktake INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_edit_entries INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_close_periods INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_view_salaries INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_accounting_payment INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_accounting_receipt INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_accounting_journal INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_accounting_safes INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_accounting_reports INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_website_identity INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_website_pages INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_website_promos INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_travel_customers INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_travel_branches INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_travel_tasks INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_services_flights INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_services_hotels INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_services_visas_buses INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_services_packages INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_sales_invoices INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_sales_quotes INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_sales_commissions INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_sales_reports INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_purchases_requests INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_purchases_invoices INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_purchases_payments INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_hr_employees INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_hr_attendance INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_hr_salaries INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_hr_loans INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_admin_users INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_admin_backup INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_admin_settings INTEGER NOT NULL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN assigned_safe_id INTEGER DEFAULT NULL"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_safes_manage INTEGER"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN perm_safes_operate INTEGER"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN allowed_modules TEXT DEFAULT NULL"); } catch {}

  // Standardize printer settings table (Default 8mm left margin for 80mm thermal printers to prevent edge clipping)
  try {
    db.exec(`INSERT OR IGNORE INTO printer_settings (id, paper_width, left_margin, right_margin, top_margin, bottom_margin, font_size, line_spacing, characters_per_line)
             VALUES (1, 80, 8, 4, 2, 2, 11, 2, 48)`);
  } catch {}

  // Journal entries & lines multi-currency and Onyx voucher metadata columns
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN currency TEXT DEFAULT 'YER'"); } catch {}
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN currency_rate REAL DEFAULT 1.0"); } catch {}
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN reference_no TEXT"); } catch {}
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN doc_type TEXT DEFAULT 'قيد عادي'"); } catch {}
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN cost_center_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN entry_class TEXT DEFAULT 'عام'"); } catch {}
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN tx_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN attachments TEXT"); } catch {}
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN is_reversed INTEGER DEFAULT 0"); } catch {}

  // Travel Passengers Umrah & Stay Monitoring columns
  try { db.exec("ALTER TABLE travel_passengers ADD COLUMN visa_type TEXT DEFAULT 'تأشيرة عمره'"); } catch {}
  try { db.exec("ALTER TABLE travel_passengers ADD COLUMN travel_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_passengers ADD COLUMN program_duration_days INTEGER DEFAULT 90"); } catch {}
  try { db.exec("ALTER TABLE travel_passengers ADD COLUMN expected_exit_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_passengers ADD COLUMN remaining_days INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_passengers ADD COLUMN travel_status TEXT DEFAULT 'داخل مكة'"); } catch {}

  try { db.exec("ALTER TABLE journal_entry_lines ADD COLUMN currency TEXT DEFAULT 'YER'"); } catch {}
  try { db.exec("ALTER TABLE journal_entry_lines ADD COLUMN exchange_rate REAL DEFAULT 1.0"); } catch {}
  try { db.exec("ALTER TABLE journal_entry_lines ADD COLUMN foreign_amount REAL DEFAULT 0.0"); } catch {}
  try { db.exec("ALTER TABLE journal_entry_lines ADD COLUMN cost_center_id INTEGER"); } catch {}

  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS stock_receipt_vouchers (
        id TEXT PRIMARY KEY,
        voucher_number TEXT UNIQUE NOT NULL,
        warehouse_name TEXT DEFAULT 'المخزن الرئيسي',
        receipt_type TEXT,
        supplier_name TEXT,
        notes TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        status TEXT DEFAULT 'approved',
        cancelled_at TEXT,
        cancelled_by TEXT,
        cancel_reason TEXT
      );
    `);
  } catch (e) {}

  // categories table cost/revenue migrations
  try { db.exec("ALTER TABLE categories ADD COLUMN cost REAL DEFAULT 0.0"); } catch {}
  try { db.exec("ALTER TABLE categories ADD COLUMN revenue REAL DEFAULT 0.0"); } catch {}

  // orders table migrations
  try { db.exec("ALTER TABLE order_items ADD COLUMN category_id INTEGER REFERENCES categories(id)"); } catch {}
  try { db.exec("ALTER TABLE order_items ADD COLUMN category_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE orders ADD COLUMN order_type TEXT NOT NULL DEFAULT 'dine-in'"); } catch {}
  try { db.exec("ALTER TABLE orders ADD COLUMN table_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE orders ADD COLUMN status TEXT DEFAULT 'completed'"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN balance REAL DEFAULT 0.0"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN customer_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE suppliers ADD COLUMN mobile_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_suppliers ADD COLUMN mobile_number TEXT"); } catch {}
  try {
    const checkBank = db.prepare("SELECT * FROM accounts WHERE code = '11102'").get();
    if (!checkBank) {
      db.prepare("INSERT INTO accounts (code, name, type, parent_code, balance, currency, auto_add, level) VALUES ('11102', 'الحسابات البنكية والمصارف (Bank Accounts)', 'asset', '11000', 0, 'YER', 1, 2)").run();
    }
  } catch {}
  try { db.exec("ALTER TABLE printer_settings ADD COLUMN main_printer_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN allow_meal_deduction INTEGER NOT NULL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN can_discount INTEGER NOT NULL DEFAULT 0"); } catch {}
  try { db.exec("UPDATE users SET can_discount = 1 WHERE role IN ('admin', 'developer', 'accountant')"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN email TEXT"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN phone TEXT"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN default_branch_id INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN language TEXT DEFAULT 'عربي'"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN timezone TEXT DEFAULT 'GMT+3'"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN status TEXT DEFAULT 'نشط'"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN full_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE orders ADD COLUMN is_employee_meal INTEGER NOT NULL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE orders ADD COLUMN employee_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE orders ADD COLUMN safe_id INTEGER REFERENCES safes(id)"); } catch {}
  try { db.exec("ALTER TABLE cash_shifts ADD COLUMN safe_id INTEGER REFERENCES safes(id)"); } catch {}
  try { db.exec("ALTER TABLE cash_shifts ADD COLUMN branch_id INTEGER DEFAULT 1"); } catch {}
  
  // Safe box migrations and seeding
  try { db.exec("ALTER TABLE safes ADD COLUMN opening_balance REAL DEFAULT 0.0"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN actual_balance REAL DEFAULT 0.0"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN difference REAL DEFAULT 0.0"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN status TEXT DEFAULT 'open'"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN branch_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN cashier_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN last_closing_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN reconciliation_reason TEXT"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN base_balance REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN base_currency TEXT DEFAULT 'YER'"); } catch {}
  try { db.exec("ALTER TABLE safes ADD COLUMN safe_type TEXT DEFAULT 'cashier'"); } catch {}
  try { db.exec("UPDATE safes SET safe_type = 'main' WHERE (safe_type IS NULL OR safe_type = '' OR safe_type = 'cashier') AND (name LIKE '%رئيسي%' OR name LIKE '%Main%')"); } catch {}

  try { db.exec("ALTER TABLE returns ADD COLUMN approved_by INTEGER REFERENCES users(id)"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN approved_at TEXT"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN status TEXT DEFAULT 'approved'"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN branch_id INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN warehouse_id INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN return_type TEXT DEFAULT 'مردود مبيعات نقدي'"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN safe_id INTEGER REFERENCES safes(id)"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN currency TEXT DEFAULT 'ريال'"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN exchange_rate REAL DEFAULT 1.0"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN cost_center TEXT DEFAULT '101'"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN delegate_id TEXT"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN driver_id TEXT"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN region_id TEXT"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN reference_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN commission_rate REAL DEFAULT 0.0"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN attachments_count INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN is_suspended INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN is_posted INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN subtotal REAL DEFAULT 0.0"); } catch {}
  try {
    db.exec(`
      UPDATE products 
      SET barcode = '6281000000' || printf('%02d', id) 
      WHERE barcode IS NULL OR barcode = '' OR TRIM(barcode) = '';
    `);
  } catch (e) {}
  try { db.exec("ALTER TABLE returns ADD COLUMN tax REAL DEFAULT 0.0"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN additional_charges REAL DEFAULT 0.0"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN entry_device TEXT DEFAULT 'WORKSTATION-01'"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN print_count INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE returns ADD COLUMN edit_count INTEGER DEFAULT 0"); } catch {}

  try { db.exec("ALTER TABLE return_items ADD COLUMN item_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE return_items ADD COLUMN unit TEXT DEFAULT 'حبة'"); } catch {}
  try { db.exec("ALTER TABLE return_items ADD COLUMN invoice_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE return_items ADD COLUMN original_quantity INTEGER DEFAULT 1"); } catch {}

  // Convert old invoice numbers to clean plain integers (1, 2, 3...)
  try {
    db.exec(`
      UPDATE orders 
      SET invoice_number = CAST(id AS TEXT);
    `);
    db.exec(`
      UPDATE returns 
      SET invoice_number = CAST(COALESCE(order_id, 1) AS TEXT);
    `);
  } catch (e) {
    console.error("Migration error updating invoice numbers:", e);
  }

  try { db.exec("ALTER TABLE expenses ADD COLUMN safe_id INTEGER REFERENCES safes(id)"); } catch {}
  try { db.exec("ALTER TABLE vouchers ADD COLUMN safe_id INTEGER REFERENCES safes(id)"); } catch {}
  try { db.exec("ALTER TABLE licenses ADD COLUMN status TEXT DEFAULT 'active'"); } catch {}
  try { db.exec("ALTER TABLE licenses ADD COLUMN target_version TEXT DEFAULT '1.1.0'"); } catch {}
  try { db.exec("ALTER TABLE licenses ADD COLUMN license_type TEXT DEFAULT 'cloud'"); } catch {}
  try { db.exec("ALTER TABLE licenses ADD COLUMN notes TEXT"); } catch {}
  try { db.exec("ALTER TABLE license_devices ADD COLUMN authorized_by TEXT DEFAULT 'مطور النظام'"); } catch {}
  try { db.exec("ALTER TABLE license_devices ADD COLUMN status TEXT DEFAULT 'authorized'"); } catch {}
  try { db.exec("ALTER TABLE license_devices ADD COLUMN registered_at TEXT"); } catch {}
  try { db.exec("UPDATE license_devices SET registered_at = COALESCE(registered_at, last_active, datetime('now', 'localtime')) WHERE registered_at IS NULL"); } catch {}
  try {
    const safeCount = (db.prepare("SELECT COUNT(*) as c FROM safes").get() as { c: number }).c;
    if (safeCount === 0) {
      db.prepare("INSERT INTO safes (name, balance, opening_balance, actual_balance, base_balance, currency, safe_type, branch_id, notes, active) VALUES (?, 0, 0, 0, 0, ?, 'main', 1, ?, 1)")
        .run("الصندوق الرئيسي", "ريال", "الصندوق الرئيسي للنظام");
    }
  } catch (e) {
    console.error("Error seeding default safe:", e);
  }
  // Ensure developer and admin users exist and have correct roles & full permissions
  try {
    const devUser = db.prepare("SELECT id FROM users WHERE username='developer'").get() as any;
    if (!devUser) {
      const devHash = hashPassword("dev123");
      db.prepare(`INSERT INTO users (username, password_hash, name, role, active, can_discount, perm_create_invoice, perm_edit_invoice, perm_cancel_invoice, perm_return, perm_view_prices, perm_view_profits, perm_edit_stock, perm_stocktake, perm_edit_entries, perm_close_periods, perm_view_salaries) VALUES (?,?,?,?,1,1,1,1,1,1,1,1,1,1,1,1,1)`)
        .run("developer", devHash, "مطور النظام", "developer");
    } else {
      db.prepare("UPDATE users SET role = 'developer', active = 1, can_discount = 1 WHERE username = 'developer'").run();
    }

    const adminUser = db.prepare("SELECT id FROM users WHERE username='admin'").get() as any;
    if (!adminUser) {
      const adminHash = hashPassword("admin123");
      db.prepare(`INSERT INTO users (username, password_hash, name, role, active, can_discount, perm_create_invoice, perm_edit_invoice, perm_cancel_invoice, perm_return, perm_view_prices, perm_view_profits, perm_edit_stock, perm_stocktake, perm_edit_entries, perm_close_periods, perm_view_salaries) VALUES (?,?,?,?,1,1,1,1,1,1,1,1,1,1,1,1,1)`)
        .run("admin", adminHash, "مدير عام الشركة", "admin");
    } else {
      db.prepare("UPDATE users SET role = 'admin', active = 1, can_discount = 1 WHERE username = 'admin'").run();
    }

    // Upgrade all admin/general manager accounts to full permission flags
    db.prepare(`
      UPDATE users 
      SET 
        perm_create_invoice = 1,
        perm_edit_invoice = 1,
        perm_cancel_invoice = 1,
        perm_return = 1,
        perm_view_prices = 1,
        perm_view_profits = 1,
        perm_edit_stock = 1,
        perm_stocktake = 1,
        perm_edit_entries = 1,
        perm_close_periods = 1,
        perm_view_salaries = 1,
        can_discount = 1,
        active = 1
      WHERE role IN ('admin', 'developer', 'general_manager', 'مدير', 'مدير عام', 'مدير عام الشركة') OR username IN ('admin', 'developer')
    `).run();
  } catch (e) {
    console.error("Error ensuring admin/developer users:", e);
  }
  // printer_settings default row & automatic calibration for 80mm thermal printers
  try {
    db.exec(`INSERT OR IGNORE INTO printer_settings (id, paper_width, left_margin, right_margin, top_margin, bottom_margin, font_size, line_spacing, characters_per_line)
             VALUES (1, 80, 8, 4, 2, 2, 11, 2, 48)`);
    // Calibrate any legacy records where left_margin was set to 1.5 or < 8
    db.exec(`UPDATE printer_settings SET left_margin = 8, right_margin = 4, font_size = 11 WHERE id = 1 AND (left_margin <= 2 OR left_margin IS NULL)`);
  } catch {}

  try { db.exec("ALTER TABLE purchase_returns ADD COLUMN invoice_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE purchase_returns ADD COLUMN return_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE suppliers ADD COLUMN tax_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE suppliers ADD COLUMN commercial_register TEXT"); } catch {}
  try { db.exec("ALTER TABLE suppliers ADD COLUMN payment_terms TEXT DEFAULT '30 يوم'"); } catch {}
  try { db.exec("ALTER TABLE suppliers ADD COLUMN contact_person TEXT"); } catch {}
  try { db.exec("ALTER TABLE suppliers ADD COLUMN bank_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE suppliers ADD COLUMN bank_account TEXT"); } catch {}
  try { db.exec("ALTER TABLE suppliers ADD COLUMN notes TEXT"); } catch {}

  // ────────────────────────────────────────────────────────
  // TRAVEL & TOURISM ERP TABLES & MIGRATIONS
  // ────────────────────────────────────────────────────────
  try { db.exec("ALTER TABLE customers ADD COLUMN name_en TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN alternate_phone TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN nationality TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN country TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN dob TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN gender TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN national_id TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN passport_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN passport_issue_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN passport_expiry_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN employer TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN notes TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN customer_type TEXT DEFAULT 'individual'"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN id_image_url TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN phone_verified INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN password_hash TEXT"); } catch {}

  // travel_hotels two-party system & multi-currency migrations
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN voucher_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN hotel_db_id INTEGER REFERENCES travel_hotels_db(id)"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN country TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN city TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN customer_days INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_days INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN customer_currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN commission_currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN customer_statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN commission_statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN commission REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN profit REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN rooms_count INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN guests_count INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN meal_plan TEXT DEFAULT 'إفطار شامل (Bed & Breakfast)'"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN payment_method TEXT DEFAULT 'cash'"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN payment_status TEXT DEFAULT 'paid'"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN paid_amount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN remaining_balance REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_payment_method TEXT DEFAULT 'credit'"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_payment_status TEXT DEFAULT 'unpaid'"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_paid_amount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_remaining_balance REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN guest_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN guest_phone TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN guest_passport TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN confirmation_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN issue_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN customer_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_office_id INTEGER REFERENCES travel_partner_offices(id)"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_office_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels ADD COLUMN supplier_name TEXT"); } catch {}

  // travel_bus_bookings two-party system & supplier payment migrations
  try { db.exec("ALTER TABLE travel_bus_bookings ADD COLUMN supplier_payment_method TEXT DEFAULT 'credit'"); } catch {}
  try { db.exec("ALTER TABLE travel_bus_bookings ADD COLUMN supplier_payment_status TEXT DEFAULT 'unpaid'"); } catch {}
  try { db.exec("ALTER TABLE travel_bus_bookings ADD COLUMN supplier_paid_amount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_bus_bookings ADD COLUMN supplier_remaining_balance REAL DEFAULT 0"); } catch {}

  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS travel_passengers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
        name_ar TEXT NOT NULL,
        name_en TEXT NOT NULL,
        title TEXT DEFAULT 'Mr',
        dob TEXT,
        gender TEXT,
        nationality TEXT,
        passport_number TEXT,
        passport_issue_date TEXT,
        passport_expiry_date TEXT,
        passport_issue_place TEXT,
        passport_type TEXT DEFAULT 'عادي',
        national_id TEXT,
        phone TEXT,
        email TEXT,
        visa_type TEXT DEFAULT 'تأشيرة عمره',
        travel_date TEXT,
        program_duration_days INTEGER DEFAULT 90,
        expected_exit_date TEXT,
        remaining_days INTEGER,
        travel_status TEXT DEFAULT 'داخل مكة',
        special_notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_bookings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_number TEXT UNIQUE NOT NULL,
        service_type TEXT NOT NULL DEFAULT 'flight',
        customer_id INTEGER REFERENCES customers(id),
        passenger_id INTEGER REFERENCES travel_passengers(id),
        airline_supplier TEXT,
        flight_number TEXT,
        origin_city TEXT,
        destination_city TEXT,
        departure_date TEXT,
        return_date TEXT,
        ticket_number TEXT,
        pnr TEXT,
        status TEXT DEFAULT 'confirmed',
        issue_date TEXT,
        cost_price REAL DEFAULT 0,
        selling_price REAL DEFAULT 0,
        commission REAL DEFAULT 0,
        paid_amount REAL DEFAULT 0,
        remaining_balance REAL DEFAULT 0,
        payment_status TEXT DEFAULT 'paid',
        payment_method TEXT DEFAULT 'cash',
        branch_id INTEGER DEFAULT 1,
        user_id INTEGER REFERENCES users(id),
        user_name TEXT,
        notes TEXT,
        missing_docs TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_visas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        visa_number TEXT UNIQUE,
        customer_id INTEGER REFERENCES customers(id),
        passenger_id INTEGER REFERENCES travel_passengers(id),
        country TEXT NOT NULL,
        visa_type TEXT DEFAULT 'سياحية',
        status TEXT DEFAULT 'under_process',
        application_date TEXT,
        expiry_date TEXT,
        cost_price REAL DEFAULT 0,
        selling_price REAL DEFAULT 0,
        missing_docs TEXT,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_hotels (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_ref TEXT UNIQUE,
        voucher_number TEXT,
        confirmation_number TEXT,
        customer_id INTEGER REFERENCES customers(id),
        customer_name TEXT,
        passenger_id INTEGER REFERENCES travel_passengers(id),
        guest_name TEXT,
        guest_phone TEXT,
        guest_passport TEXT,
        hotel_db_id INTEGER REFERENCES travel_hotels_db(id),
        hotel_name TEXT NOT NULL,
        country TEXT,
        city TEXT,
        city_country TEXT,
        check_in TEXT,
        check_out TEXT,
        room_type TEXT DEFAULT 'مزدوجة',
        nights INTEGER DEFAULT 1,
        customer_days INTEGER DEFAULT 1,
        supplier_days INTEGER DEFAULT 1,
        rooms_count INTEGER DEFAULT 1,
        guests_count INTEGER DEFAULT 1,
        meal_plan TEXT DEFAULT 'إفطار شامل (Bed & Breakfast)',
        cost_price REAL DEFAULT 0,
        selling_price REAL DEFAULT 0,
        commission REAL DEFAULT 0,
        profit REAL DEFAULT 0,
        customer_currency TEXT DEFAULT 'SAR',
        supplier_currency TEXT DEFAULT 'SAR',
        commission_currency TEXT DEFAULT 'SAR',
        customer_statement TEXT,
        supplier_statement TEXT,
        commission_statement TEXT,
        payment_method TEXT DEFAULT 'cash',
        payment_status TEXT DEFAULT 'paid',
        paid_amount REAL DEFAULT 0,
        remaining_balance REAL DEFAULT 0,
        supplier_payment_method TEXT DEFAULT 'credit',
        supplier_payment_status TEXT DEFAULT 'unpaid',
        supplier_paid_amount REAL DEFAULT 0,
        supplier_remaining_balance REAL DEFAULT 0,
        supplier_office_id INTEGER REFERENCES travel_partner_offices(id),
        supplier_office_name TEXT,
        supplier_id INTEGER,
        supplier_name TEXT,
        status TEXT DEFAULT 'confirmed',
        issue_date TEXT,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_contact_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        contact_date TEXT DEFAULT (datetime('now', 'localtime')),
        contact_type TEXT DEFAULT 'اتصال',
        summary TEXT NOT NULL,
        user_name TEXT
      );

      CREATE TABLE IF NOT EXISTS travel_documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_type TEXT NOT NULL DEFAULT 'جواز السفر',
        title TEXT NOT NULL,
        file_url TEXT,
        file_name TEXT,
        file_size INTEGER DEFAULT 0,
        customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
        passenger_id INTEGER REFERENCES travel_passengers(id) ON DELETE SET NULL,
        booking_id INTEGER REFERENCES travel_bookings(id) ON DELETE SET NULL,
        visa_id INTEGER REFERENCES travel_visas(id) ON DELETE SET NULL,
        expiry_date TEXT,
        notify_before_days INTEGER DEFAULT 30,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_airlines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name_ar TEXT NOT NULL,
        name_en TEXT,
        iata_code TEXT NOT NULL,
        icao_code TEXT,
        country TEXT,
        phone TEXT,
        email TEXT,
        agent_name TEXT,
        default_commission_percent REAL DEFAULT 0,
        booking_conditions TEXT,
        notes TEXT,
        active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_airports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        country TEXT NOT NULL,
        city TEXT NOT NULL,
        airport_name_ar TEXT NOT NULL,
        airport_name_en TEXT,
        iata_code TEXT NOT NULL UNIQUE,
        icao_code TEXT,
        active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_hotels_db (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name_ar TEXT NOT NULL,
        name_en TEXT,
        country TEXT NOT NULL,
        city TEXT NOT NULL,
        star_rating INTEGER DEFAULT 4,
        address TEXT,
        phone TEXT,
        email TEXT,
        supplier_name TEXT,
        default_commission_percent REAL DEFAULT 0,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_ticket_refunds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        refund_number TEXT UNIQUE NOT NULL,
        booking_id INTEGER REFERENCES travel_bookings(id),
        ticket_number TEXT,
        pnr TEXT,
        customer_id INTEGER REFERENCES customers(id),
        passenger_id INTEGER REFERENCES travel_passengers(id),
        original_ticket_price REAL DEFAULT 0,
        original_selling_price REAL DEFAULT 0,
        airline_penalty REAL DEFAULT 0,
        office_refund_fee REAL DEFAULT 0,
        refunded_commission REAL DEFAULT 0,
        net_refund_to_customer REAL DEFAULT 0,
        office_net_profit_loss REAL DEFAULT 0,
        refund_reason TEXT,
        payment_method TEXT DEFAULT 'cash',
        safe_id INTEGER REFERENCES safes(id),
        user_id INTEGER REFERENCES users(id),
        user_name TEXT,
        refund_date TEXT DEFAULT (date('now')),
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_booking_modifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_id INTEGER REFERENCES travel_bookings(id),
        pnr TEXT,
        modification_type TEXT DEFAULT 'تغيير رحلة',
        old_flight_details TEXT,
        new_flight_details TEXT,
        fare_difference REAL DEFAULT 0,
        airline_reissue_fee REAL DEFAULT 0,
        office_modification_fee REAL DEFAULT 0,
        total_additional_cost REAL DEFAULT 0,
        total_additional_charge_to_customer REAL DEFAULT 0,
        notes TEXT,
        user_id INTEGER REFERENCES users(id),
        user_name TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_approvals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_code TEXT UNIQUE,
        request_type TEXT NOT NULL,
        entity_type TEXT,
        entity_id INTEGER,
        requested_by_id INTEGER REFERENCES users(id),
        requested_by_name TEXT,
        customer_name TEXT,
        amount REAL DEFAULT 0,
        currency TEXT DEFAULT 'SAR',
        reason TEXT,
        details_json TEXT,
        status TEXT DEFAULT 'pending',
        reviewed_by_id INTEGER REFERENCES users(id),
        reviewed_by_name TEXT,
        review_note TEXT,
        reviewed_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
    `);
  } catch (e) {
    console.error("Error running travel migrations:", e);
  }

  // Alter existing travel_bookings with additional fields
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN airline_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN airline_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN origin_airport_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN destination_airport_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN routing_details TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN departure_time TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN arrival_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN arrival_time TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN travel_class TEXT DEFAULT 'اقتصادية'"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN fare_basis TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN baggage_weight REAL DEFAULT 30"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN baggage_pieces INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN ticket_price REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN taxes REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN service_fee REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN discount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN profit REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN issued_by_user_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN issued_by_user_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN issue_time TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN supplier_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN supplier_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN paid_amount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN remaining_balance REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN supplier_currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN customer_currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN booking_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN booking_type TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN customer_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN passenger_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN traveler_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN passport_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN destination TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN service_details TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN sell_price REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN airline TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN customer_statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN supplier_statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN supplier_payment_method TEXT DEFAULT 'credit'"); } catch {}
  try { db.exec("ALTER TABLE travel_bookings ADD COLUMN flight_status TEXT DEFAULT 'مؤكدة'"); } catch {}

  // travel_passengers
  try { db.exec("ALTER TABLE travel_passengers ADD COLUMN full_name_ar TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_passengers ADD COLUMN full_name_en TEXT"); } catch {}

  // travel_commissions
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN source_type TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN source_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN customer_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN supplier_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN supplier_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN service_description TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN cost_amount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN sell_amount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN sale_amount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN commission_amount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN commission_rate REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN earned_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN agent_user_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_commissions ADD COLUMN agent_user_name TEXT"); } catch {}

  // travel_notifications
  try { db.exec("ALTER TABLE travel_notifications ADD COLUMN channel TEXT DEFAULT 'whatsapp'"); } catch {}
  try { db.exec("ALTER TABLE travel_notifications ADD COLUMN recipient TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_notifications ADD COLUMN message_body TEXT"); } catch {}

  // travel_invoices
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN grand_total REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN issue_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN status TEXT DEFAULT 'confirmed'"); } catch {}

  // fiscal_periods
  try { db.exec("ALTER TABLE fiscal_periods ADD COLUMN fiscal_year TEXT DEFAULT '2026'"); } catch {}

  // purchase_order_items
  try { db.exec("ALTER TABLE purchase_order_items ADD COLUMN received_qty REAL DEFAULT 0"); } catch {}

  // returns
  try { db.exec("ALTER TABLE returns ADD COLUMN discount REAL DEFAULT 0"); } catch {}

  // journal_entries
  try { db.exec("ALTER TABLE journal_entries ADD COLUMN reference_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE journal_entry_lines ADD COLUMN account_code TEXT"); } catch {}

  // inventory
  try { db.exec("ALTER TABLE stock_return_vouchers ADD COLUMN reference_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE stock_transfers ADD COLUMN from_warehouse_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE stock_transfers ADD COLUMN to_warehouse_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE stocktakes ADD COLUMN type TEXT DEFAULT 'full'"); } catch {}
  try { db.exec("ALTER TABLE stocktakes ADD COLUMN performed_by TEXT"); } catch {}

  // Alter travel_visas
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN application_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN expected_travel_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN duration_days INTEGER DEFAULT 30"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN office_fees REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN paid_amount REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN remaining_balance REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN responsible_employee TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN embassy_entity TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN supplier_agent TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN checklist_passport INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN checklist_photos INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN checklist_hotel INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN checklist_ticket INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN checklist_bank INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN checklist_job_letter INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN checklist_insurance INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN checklist_extra INTEGER DEFAULT 0"); } catch {}

  // Visa Action and Status tracking columns (مؤشرة، مرفوضة، مسلمة للعميل، سبب الرفض، المستلم)
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN issued_visa_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN issue_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN rejection_reason TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN rejection_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN delivered_to TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN delivery_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN delivery_method TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN delivery_notes TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN border_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN service_voucher_no TEXT"); } catch {}

  // Two-party (Customer & Delegated Supplier Office) and Multi-currency fields
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN supplier_office_id INTEGER REFERENCES travel_partner_offices(id)"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN supplier_office_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN customer_currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN customer_statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN supplier_currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN supplier_statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN agency_commission REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN commission_currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN exchange_rate REAL DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN account_entry_id INTEGER"); } catch {}
  
  // Visa step-by-step workflow tracking columns
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN outward_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN batch_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN outward_voucher_no TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN inward_date TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN inward_note TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN inward_status TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN department TEXT DEFAULT 'عام'"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN delivery_type TEXT DEFAULT 'باليد'"); } catch {}

  // Payment method and invoicing for transactions/visas
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN payment_method TEXT DEFAULT 'cash'"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN payment_status TEXT DEFAULT 'paid'"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN invoice_number TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_visas ADD COLUMN tax_amount REAL DEFAULT 0"); } catch {}

  // Universal Service Returns & Refunds Table (فواتير مردود الخدمات ومردود المعاملات)
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS travel_service_returns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        return_number TEXT UNIQUE,
        original_service_ref TEXT,
        service_type TEXT NOT NULL,
        service_category_name TEXT DEFAULT 'مردود معاملات',
        service_item_id INTEGER,
        customer_id INTEGER REFERENCES customers(id),
        customer_name TEXT,
        passenger_name TEXT,
        statement TEXT,
        return_date TEXT,
        currency TEXT DEFAULT 'SAR',
        exchange_rate REAL DEFAULT 1.0,
        original_amount REAL DEFAULT 0,
        penalty_amount REAL DEFAULT 0,
        agency_refund_fee REAL DEFAULT 0,
        net_refund_amount REAL DEFAULT 0,
        supplier_penalty REAL DEFAULT 0,
        supplier_refund_amount REAL DEFAULT 0,
        supplier_id INTEGER,
        supplier_name TEXT,
        supplier_type TEXT,
        refund_method TEXT DEFAULT 'credit_balance',
        debit_account_code TEXT DEFAULT '41020',
        credit_account_code TEXT DEFAULT '11100',
        reason TEXT,
        notes TEXT,
        journal_entry_id INTEGER,
        created_by_user_id INTEGER,
        created_by_user_name TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      )
    `);
  } catch (e) {}

  // Centralized Sales & Invoices Multi-Service, Two-Party & Accounting Impact Fields
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN customer_statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN currency TEXT DEFAULT 'SAR'"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN exchange_rate REAL DEFAULT 1.0"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN debit_account_code TEXT DEFAULT '11100'"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN credit_account_code TEXT DEFAULT '41000'"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN commission_account_code TEXT DEFAULT '45000'"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN supplier_account_code TEXT DEFAULT '21100'"); } catch {}
  try { db.exec("ALTER TABLE travel_invoices ADD COLUMN total_commission REAL DEFAULT 0"); } catch {}

  try { db.exec("ALTER TABLE travel_invoice_items ADD COLUMN supplier_type TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_invoice_items ADD COLUMN supplier_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE travel_invoice_items ADD COLUMN supplier_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_invoice_items ADD COLUMN statement TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_invoice_items ADD COLUMN agency_commission REAL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE travel_invoice_items ADD COLUMN accounting_impact_account TEXT DEFAULT '41000'"); } catch {}

  // Alter customers for office affiliation
  try { db.exec("ALTER TABLE customers ADD COLUMN affiliation_type TEXT DEFAULT 'direct'"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN office_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN office_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE customers ADD COLUMN office_phone TEXT"); } catch {}

  // Create travel_partner_offices
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS travel_partner_offices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        name_en TEXT,
        office_type TEXT DEFAULT 'partner_agency',
        city TEXT,
        phone TEXT,
        email TEXT,
        contact_person TEXT,
        commission_rate REAL DEFAULT 0,
        active INTEGER DEFAULT 1,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
    `);
  } catch (e) {
    console.error("Error setting up travel_partner_offices:", e);
  }

  // Seed default Airlines catalog (pure IATA carrier codes & names, no fake contacts)
  try {
    const countAirlines = (db.prepare("SELECT COUNT(*) as c FROM travel_airlines").get() as { c: number }).c;
    if (countAirlines === 0) {
      const stmt = db.prepare(`
        INSERT INTO travel_airlines (name_ar, name_en, iata_code, icao_code, country, phone, email, agent_name, default_commission_percent, booking_conditions)
        VALUES (?, ?, ?, ?, ?, '', '', '', ?, ?)
      `);
      stmt.run("الخطوط الجوية اليمنية", "Yemenia", "IY", "IYE", "اليمن", 5, "إرجاع واستبدال حسب فئة التذكرة");
      stmt.run("الخطوط الجوية السعودية", "Saudia", "SV", "SVA", "السعودية", 6, "تأكيد الحجز قبل 24 ساعة");
      stmt.run("طيران الإمارات", "Emirates", "EK", "UAE", "الإمارات", 7, "تطبق شروط الأمتعة حسب الدرجة");
      stmt.run("الخطوط الجوية القطرية", "Qatar Airways", "QR", "QTR", "قطر", 6, "إصدار فوري");
      stmt.run("مصر للطيران", "EgyptAir", "MS", "MSR", "مصر", 5, "تأكيدات المجموعات قبل أسبوعين");
      stmt.run("طيران الاتحاد", "Etihad", "EY", "ETD", "الإمارات", 6, "شروط الجواز ساري 6 أشهر");
      stmt.run("فلاي دبي", "flydubai", "FZ", "FDB", "الإمارات", 4, "طيران اقتصادي بدون أمتعة مجانية للفئة العادية");
      stmt.run("طيران ناس", "Flynas", "XY", "KNE", "السعودية", 4, "تأكيدات وتعديل إلكتروني");
    }
  } catch (e) {
    console.error("Error seeding travel airlines:", e);
  }

  // Seed default Airports catalog (IATA / ICAO reference codes)
  try {
    const countAirports = (db.prepare("SELECT COUNT(*) as c FROM travel_airports").get() as { c: number }).c;
    if (countAirports === 0) {
      const stmt = db.prepare(`
        INSERT INTO travel_airports (country, city, airport_name_ar, airport_name_en, iata_code, icao_code)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      stmt.run("اليمن", "صنعاء", "مطار صنعاء الدولي", "Sana'a International Airport", "SAH", "OYSN");
      stmt.run("اليمن", "عدن", "مطار عدن الدولي", "Aden International Airport", "ADE", "OYAA");
      stmt.run("اليمن", "سيئون", "مطار سيئون الدولي", "Seiyun International Airport", "GXF", "OYSY");
      stmt.run("اليمن", "الريان", "مطار الريان الدولي", "Riyan International Airport", "RIY", "OYRN");
      stmt.run("السعودية", "جدة", "مطار الملك عبد العزيز الدولي", "King Abdulaziz Int'l Airport", "JED", "OEJN");
      stmt.run("السعودية", "الرياض", "مطار الملك خالد الدولي", "King Khalid Int'l Airport", "RUH", "OERK");
      stmt.run("السعودية", "المدينة المنورة", "مطار الأمير محمد بن عبد العزيز", "Prince Mohammad bin Abdulaziz Airport", "MED", "OEMA");
      stmt.run("مصر", "القاهرة", "مطار القاهرة الدولي", "Cairo International Airport", "CAI", "HECA");
      stmt.run("الإمارات", "دبي", "مطار دبي الدولي", "Dubai International Airport", "DXB", "OMDB");
      stmt.run("قطر", "الدوحة", "مطار حمد الدولي", "Hamad International Airport", "DOH", "OTHH");
      stmt.run("الأردن", "عمان", "مطار الملكة علياء الدولي", "Queen Alia Int'l Airport", "AMM", "OJAI");
      stmt.run("تركيا", "إسطنبول", "مطار إسطنبول الدولي", "Istanbul International Airport", "IST", "LTFM");
    }
  } catch (e) {
    console.error("Error seeding travel airports:", e);
  }

  // ────────────────────────────────────────────────────────
  // MODULES 15 - 21: TRAVEL MODULES EXTENSION SCHEMA
  // ────────────────────────────────────────────────────────
  try {
    db.exec(`
      -- Module 15: Tour Packages & Itinerary
      CREATE TABLE IF NOT EXISTS travel_packages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        package_code TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        destination TEXT NOT NULL,
        days_count INTEGER DEFAULT 1,
        nights_count INTEGER DEFAULT 0,
        hotels_info TEXT,
        trips_info TEXT,
        transport_info TEXT,
        meals_info TEXT,
        activities_info TEXT,
        tour_guide TEXT,
        insurance_info TEXT,
        cost_price REAL DEFAULT 0,
        selling_price REAL DEFAULT 0,
        commission REAL DEFAULT 0,
        profit REAL DEFAULT 0,
        status TEXT DEFAULT 'active',
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_package_itinerary (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        package_id INTEGER REFERENCES travel_packages(id) ON DELETE CASCADE,
        day_number INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        activity_time TEXT,
        location TEXT,
        notes TEXT
      );

      -- Module 16: Transportation & Logistics
      CREATE TABLE IF NOT EXISTS travel_vehicles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        vehicle_type TEXT DEFAULT 'سيارة',
        plate_number TEXT,
        model_year TEXT,
        capacity INTEGER DEFAULT 4,
        company_id INTEGER,
        company_name TEXT,
        status TEXT DEFAULT 'available',
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_drivers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT,
        license_number TEXT,
        nationality TEXT,
        company_id INTEGER,
        company_name TEXT,
        status TEXT DEFAULT 'available',
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_transport_companies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        contact_person TEXT,
        address TEXT,
        balance REAL DEFAULT 0,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_transports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transport_number TEXT UNIQUE NOT NULL,
        service_type TEXT DEFAULT 'استقبال مطار',
        customer_id INTEGER REFERENCES customers(id),
        passenger_id INTEGER REFERENCES travel_passengers(id),
        vehicle_id INTEGER REFERENCES travel_vehicles(id),
        driver_id INTEGER REFERENCES travel_drivers(id),
        company_id INTEGER REFERENCES travel_transport_companies(id),
        pickup_location TEXT,
        dropoff_location TEXT,
        pickup_datetime TEXT,
        flight_number TEXT,
        cost_price REAL DEFAULT 0,
        selling_price REAL DEFAULT 0,
        commission REAL DEFAULT 0,
        profit REAL DEFAULT 0,
        status TEXT DEFAULT 'scheduled',
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module: Land Transport & Bus Tickets (حجوزات تذاكر النقل البري ونظام الطرفين)
      CREATE TABLE IF NOT EXISTS travel_bus_bookings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_number TEXT UNIQUE NOT NULL,
        ticket_number TEXT,
        pnr_number TEXT,
        trip_type TEXT DEFAULT 'one_way',
        bus_type TEXT DEFAULT 'حافلة VIP فاخرة',
        bus_number TEXT,
        seat_number TEXT,
        
        -- الطرف الأول: العميل
        customer_id INTEGER REFERENCES customers(id),
        customer_name TEXT,
        passenger_id INTEGER REFERENCES travel_passengers(id),
        passenger_name TEXT,
        passenger_phone TEXT,
        passenger_national_id TEXT,
        selling_price REAL DEFAULT 0,
        customer_currency TEXT DEFAULT 'SAR',
        customer_statement TEXT,
        
        -- الطرف الثاني: شركة النقل البري
        company_id INTEGER REFERENCES travel_transport_companies(id),
        company_name TEXT,
        cost_price REAL DEFAULT 0,
        supplier_currency TEXT DEFAULT 'SAR',
        supplier_statement TEXT,
        
        -- عمولة المكتب والربح
        agency_commission REAL DEFAULT 0,
        commission_currency TEXT DEFAULT 'SAR',
        commission_statement TEXT,
        exchange_rate REAL DEFAULT 1,
        
        -- مسار الرحلة والمحطات
        origin_city TEXT,
        origin_station TEXT,
        destination_city TEXT,
        destination_station TEXT,
        departure_date TEXT,
        departure_time TEXT,
        boarding_time TEXT,
        arrival_date TEXT,
        arrival_time TEXT,
        return_departure_date TEXT,
        luggage_weight REAL DEFAULT 30,
        luggage_pieces INTEGER DEFAULT 2,
        
        -- الدفع والحالة
        payment_method TEXT DEFAULT 'cash',
        payment_status TEXT DEFAULT 'paid',
        paid_amount REAL DEFAULT 0,
        remaining_balance REAL DEFAULT 0,
        status TEXT DEFAULT 'confirmed',
        issue_date TEXT,
        issued_by TEXT,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 17: Travel Insurance
      CREATE TABLE IF NOT EXISTS travel_insurances (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        policy_number TEXT UNIQUE NOT NULL,
        insurance_company TEXT NOT NULL,
        customer_id INTEGER REFERENCES customers(id),
        passenger_id INTEGER REFERENCES travel_passengers(id),
        passenger_name TEXT,
        passport_number TEXT,
        start_date TEXT,
        end_date TEXT,
        duration_days INTEGER DEFAULT 30,
        coverage_type TEXT DEFAULT 'تأمين طبي وسياحي شامل',
        destination_country TEXT,
        cost_price REAL DEFAULT 0,
        selling_price REAL DEFAULT 0,
        commission REAL DEFAULT 0,
        profit REAL DEFAULT 0,
        status TEXT DEFAULT 'active',
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 18: Suppliers & Agents Management
      CREATE TABLE IF NOT EXISTS travel_suppliers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        supplier_type TEXT DEFAULT 'شركة طيران',
        contact_person TEXT,
        phone TEXT,
        email TEXT,
        address TEXT,
        country TEXT,
        currency TEXT DEFAULT 'ريال',
        current_balance REAL DEFAULT 0,
        bank_details TEXT,
        notes TEXT,
        active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_supplier_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        voucher_number TEXT UNIQUE NOT NULL,
        supplier_id INTEGER NOT NULL REFERENCES travel_suppliers(id),
        voucher_date TEXT NOT NULL,
        amount REAL NOT NULL,
        payment_method TEXT DEFAULT 'cash',
        safe_id INTEGER REFERENCES safes(id),
        bank_account_id INTEGER REFERENCES bank_accounts(id),
        journal_entry_id INTEGER REFERENCES journal_entries(id),
        notes TEXT,
        created_by TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 19: Centralized Sales & Invoicing System
      CREATE TABLE IF NOT EXISTS travel_invoices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_number TEXT UNIQUE NOT NULL,
        invoice_date TEXT NOT NULL,
        customer_id INTEGER REFERENCES customers(id),
        customer_name TEXT NOT NULL,
        payment_method TEXT DEFAULT 'cash',
        payment_status TEXT DEFAULT 'paid',
        cost_subtotal REAL DEFAULT 0,
        fees_subtotal REAL DEFAULT 0,
        selling_subtotal REAL DEFAULT 0,
        discount REAL DEFAULT 0,
        net_selling REAL DEFAULT 0,
        net_profit REAL DEFAULT 0,
        paid_amount REAL DEFAULT 0,
        remaining_amount REAL DEFAULT 0,
        journal_entry_id INTEGER REFERENCES journal_entries(id),
        branch_id INTEGER DEFAULT 1,
        user_id INTEGER REFERENCES users(id),
        user_name TEXT,
        notes TEXT,
        statement TEXT,
        grand_total REAL DEFAULT 0,
        issue_date TEXT,
        status TEXT DEFAULT 'confirmed',
        customer_statement TEXT,
        currency TEXT DEFAULT 'SAR',
        exchange_rate REAL DEFAULT 1.0,
        debit_account_code TEXT DEFAULT '11100',
        credit_account_code TEXT DEFAULT '41000',
        commission_account_code TEXT DEFAULT '45000',
        supplier_account_code TEXT DEFAULT '21100',
        total_commission REAL DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_invoice_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_id INTEGER NOT NULL REFERENCES travel_invoices(id) ON DELETE CASCADE,
        service_type TEXT NOT NULL,
        service_ref_id INTEGER,
        description TEXT NOT NULL,
        passenger_name TEXT,
        cost_price REAL DEFAULT 0,
        service_fees REAL DEFAULT 0,
        selling_price REAL DEFAULT 0,
        profit REAL DEFAULT 0,
        supplier_type TEXT,
        supplier_id INTEGER,
        supplier_name TEXT,
        statement TEXT,
        agency_commission REAL DEFAULT 0,
        accounting_impact_account TEXT DEFAULT '41000'
      );

      -- Module 20: Quotations System
      CREATE TABLE IF NOT EXISTS travel_quotations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quotation_number TEXT UNIQUE NOT NULL,
        quotation_date TEXT NOT NULL,
        valid_until TEXT NOT NULL,
        customer_id INTEGER REFERENCES customers(id),
        customer_name TEXT NOT NULL,
        status TEXT DEFAULT 'draft',
        total_cost REAL DEFAULT 0,
        total_fees REAL DEFAULT 0,
        total_selling REAL DEFAULT 0,
        total_profit REAL DEFAULT 0,
        terms_conditions TEXT,
        user_name TEXT,
        converted_invoice_id INTEGER REFERENCES travel_invoices(id),
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_quotation_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quotation_id INTEGER NOT NULL REFERENCES travel_quotations(id) ON DELETE CASCADE,
        service_type TEXT NOT NULL,
        description TEXT NOT NULL,
        cost_price REAL DEFAULT 0,
        service_fees REAL DEFAULT 0,
        selling_price REAL DEFAULT 0,
        profit REAL DEFAULT 0
      );

      -- Module 21: Procurement System
      CREATE TABLE IF NOT EXISTS travel_procurement_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        po_number TEXT UNIQUE NOT NULL,
        po_date TEXT NOT NULL,
        supplier_id INTEGER REFERENCES travel_suppliers(id),
        supplier_name TEXT NOT NULL,
        service_category TEXT DEFAULT 'تذاكر طيران',
        status TEXT DEFAULT 'approved',
        total_cost REAL DEFAULT 0,
        expected_selling_price REAL DEFAULT 0,
        expected_profit REAL DEFAULT 0,
        notes TEXT,
        user_name TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_procurement_invoices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pi_number TEXT UNIQUE NOT NULL,
        pi_date TEXT NOT NULL,
        po_id INTEGER REFERENCES travel_procurement_orders(id),
        supplier_id INTEGER REFERENCES travel_suppliers(id),
        supplier_name TEXT NOT NULL,
        supplier_invoice_ref TEXT,
        cost_subtotal REAL DEFAULT 0,
        fees_subtotal REAL DEFAULT 0,
        selling_subtotal REAL DEFAULT 0,
        net_profit REAL DEFAULT 0,
        payment_status TEXT DEFAULT 'paid',
        payment_method TEXT DEFAULT 'bank',
        journal_entry_id INTEGER REFERENCES journal_entries(id),
        notes TEXT,
        user_name TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_procurement_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        procurement_invoice_id INTEGER NOT NULL REFERENCES travel_procurement_invoices(id) ON DELETE CASCADE,
        service_type TEXT NOT NULL,
        description TEXT NOT NULL,
        cost_price REAL DEFAULT 0,
        fees REAL DEFAULT 0,
        selling_price REAL DEFAULT 0,
        profit REAL DEFAULT 0
      );

      -- Document Auto-Numbering Config Table
      CREATE TABLE IF NOT EXISTS document_numbering_config (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        branch_id INTEGER DEFAULT 1,
        doc_type TEXT NOT NULL,
        prefix TEXT NOT NULL,
        use_year INTEGER DEFAULT 1,
        seq_length INTEGER DEFAULT 5,
        current_seq INTEGER DEFAULT 1,
        suffix TEXT DEFAULT '',
        UNIQUE(branch_id, doc_type)
      );

      -- Travel System Notifications & Reminders
      CREATE TABLE IF NOT EXISTS travel_notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        branch_id INTEGER DEFAULT 1,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        entity_type TEXT,
        entity_id INTEGER,
        customer_name TEXT,
        passenger_name TEXT,
        due_date TEXT,
        status TEXT DEFAULT 'unread',
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Travel Operations File Attachments
      CREATE TABLE IF NOT EXISTS travel_attachments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL,
        entity_id INTEGER NOT NULL,
        file_name TEXT NOT NULL,
        file_type TEXT,
        file_size INTEGER DEFAULT 0,
        file_data TEXT,
        category TEXT DEFAULT 'مستند عام',
        created_by TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 48: Travel Tasks & Follow-ups Management
      CREATE TABLE IF NOT EXISTS travel_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_code TEXT UNIQUE,
        title TEXT NOT NULL,
        description TEXT,
        task_type TEXT DEFAULT 'general', -- 'visa_followup', 'ticket_reissue', 'quotation_followup', 'passport_expiry', 'debt_collection', 'hotel_confirm', 'general'
        priority TEXT DEFAULT 'medium', -- 'low', 'medium', 'high', 'urgent'
        status TEXT DEFAULT 'pending', -- 'pending', 'in_progress', 'completed', 'cancelled', 'overdue'
        assigned_to_user_id INTEGER REFERENCES users(id),
        assigned_to_name TEXT,
        related_entity_type TEXT, -- 'customer', 'booking', 'visa', 'invoice', 'quotation', 'passenger'
        related_entity_id INTEGER,
        related_entity_title TEXT,
        due_date TEXT,
        reminder_date TEXT,
        notes TEXT,
        created_by TEXT,
        completed_at TEXT,
        branch_id INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 44/45: Travel Visa Types and Document Requirements
      CREATE TABLE IF NOT EXISTS travel_visa_types (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        country TEXT NOT NULL,
        country_en TEXT,
        name TEXT NOT NULL,
        visa_code TEXT UNIQUE,
        visa_category TEXT DEFAULT 'سياحة', -- 'سياحة', 'عمل', 'دراسة', 'عمرة/حج', 'علاج', 'ترانزيت'
        standard_fee REAL DEFAULT 0,
        embassy_fee REAL DEFAULT 0,
        processing_days INTEGER DEFAULT 10,
        validity_days INTEGER DEFAULT 90,
        stay_days INTEGER DEFAULT 30,
        entry_type TEXT DEFAULT 'سفرة واحدة', -- 'سفرة واحدة', 'متعددة'
        required_documents TEXT, -- JSON array of requirements e.g. ["جواز ساري 6 أشهر", "صور شخصية خلفية بيضاء", "كشف حساب بنكي 6 أشهر", "حجز طيران مبدئي", "حجز فندق مؤكد", "تأمين سفر", "خطاب تعريف بالراتب"]
        notes TEXT,
        active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 44: Comprehensive Travel System Settings
      CREATE TABLE IF NOT EXISTS travel_system_settings (
        id INTEGER PRIMARY KEY DEFAULT 1,
        company_name_ar TEXT DEFAULT 'OmniFly Pro',
        company_name_en TEXT DEFAULT 'OmniFly Pro',
        iata_code TEXT DEFAULT '',
        license_number TEXT DEFAULT '',
        tax_number TEXT DEFAULT '',
        commercial_reg TEXT DEFAULT '',
        phone_primary TEXT DEFAULT '',
        phone_secondary TEXT DEFAULT '',
        email TEXT DEFAULT '',
        website TEXT DEFAULT '',
        address TEXT DEFAULT '',
        default_currency TEXT DEFAULT 'ريال',
        vat_percentage REAL DEFAULT 15.0,
        allow_selling_below_cost INTEGER DEFAULT 0,
        require_customer_for_tickets INTEGER DEFAULT 1,
        enforce_visa_document_checklist INTEGER DEFAULT 1,
        auto_generate_invoice_on_booking INTEGER DEFAULT 1,
        auto_register_commission INTEGER DEFAULT 1,
        strict_financial_deletion_prevention INTEGER DEFAULT 1,
        ticket_refund_penalty_default REAL DEFAULT 0.0,
        ticket_refund_office_fee_default REAL DEFAULT 0.0,
        invoice_header_text TEXT DEFAULT 'فاتورة مبيعات خدمات سياحية وتذاكر طيران',
        invoice_footer_terms TEXT DEFAULT '',
        ticket_header_text TEXT DEFAULT 'إشعار حجز وتذكرة إلكترونية',
        ticket_footer_terms TEXT DEFAULT 'يرجى التواجد في المطار قبل موعد الإقلاع بالوقت المحدد.',
        visa_footer_terms TEXT DEFAULT 'الموافقة على منح التأشيرة خاضعة لتقدير السفارات والقنصليات المختصة.',
        logo_url TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
    `);
  } catch (e) {
    console.error("Error creating Travel Extended Tables:", e);
  }

  // Alter audit_logs to support advanced tracking & diffs (Rule 30 & 49)
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN entity_type TEXT"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN entity_id INTEGER"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN device_name TEXT"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN ip_address TEXT"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN old_data TEXT"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN new_data TEXT"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN branch_id INTEGER DEFAULT 1"); } catch {}
  try { db.exec("ALTER TABLE audit_logs ADD COLUMN action_type TEXT DEFAULT 'update'"); } catch {}

  // Seed neutral travel_system_settings row if empty
  try {
    const tsCount = (db.prepare("SELECT COUNT(*) as c FROM travel_system_settings").get() as { c: number }).c;
    if (tsCount === 0) {
      db.prepare(`
        INSERT INTO travel_system_settings (id, company_name_ar, company_name_en, iata_code, license_number, tax_number, commercial_reg, phone_primary, phone_secondary, email, website, address, default_currency, vat_percentage, logo_url)
        VALUES (1, 'OmniFly Pro', 'OmniFly Pro', '', '', '', '', '', '', '', '', '', 'ريال', 15.0, '')
      `).run();
    }
  } catch (e) {}

  // Seed default travel_visa_types if empty
  try {
    const vtCount = (db.prepare("SELECT COUNT(*) as c FROM travel_visa_types").get() as { c: number }).c;
    if (vtCount === 0) {
      const insVt = db.prepare(`
        INSERT INTO travel_visa_types (country, country_en, name, visa_code, visa_category, standard_fee, embassy_fee, processing_days, validity_days, stay_days, entry_type, required_documents, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insVt.run(
        "فرنسا (شنغن)", "France (Schengen)", "تأشيرة شنغن سياحية", "VSA-FR-SCH", "سياحة", 650, 450, 15, 90, 30, "متعددة",
        JSON.stringify(["أصل جواز السفر ساري 6 أشهر على الأقل", "صورتان شخصيتان حديثتان خلفية بيضاء 3.5×4.5", "كشف حساب بنكي لآخر 6 أشهر مختوم", "خطاب تعريف بالراتب مصدق", "حجز طيران مبدئي مؤكد", "حجز فندقي مؤكد", "وثيقة تأمين سفر طبي معتمدة تغطي 30,000 يورو", "حضور موعد البصمة"]),
        "تشمل استخراج الموعد وتجهيز الملف والتأمين"
      );
      insVt.run(
        "بريطانيا", "United Kingdom", "تأشيرة زيارة إلكترونية وسياحية (ETA/Standard)", "VSA-UK-STD", "سياحة", 850, 550, 10, 180, 180, "متعددة",
        JSON.stringify(["أصل جواز السفر ساري", "كشف حساب بنكي لآخر 6 أشهر باللغة الإنجليزية", "تعريف راتب باللغة الإنجليزية", "حجز طيران وفندق", "صورة شخصية"]),
        "متاح التقديم على تصريح السفر الإلكتروني ETA للمواطنين المؤهلين"
      );
      insVt.run(
        "الإمارات العربية المتحدة", "United Arab Emirates", "تأشيرة سياحية إلكترونية 30/60 يوم", "VSA-UAE-EVSA", "سياحة", 350, 200, 2, 60, 30, "سفرة واحدة",
        JSON.stringify(["صورة جواز السفر واضحة بالألوان", "صورة شخصية حديثة"]),
        "إصدار إلكتروني فوري خلال 24-48 ساعة"
      );
      insVt.run(
        "مصر", "Egypt", "تأشيرة دخول إلكترونية / مسبقة", "VSA-EGY-EVSA", "سياحة", 250, 150, 3, 90, 30, "سفرة واحدة",
        JSON.stringify(["صورة الجواز ساري المفعول", "صورة شخصية", "تذكرة سفر ذهاب وعودة"]),
        "متاحة إلكترونياً أو عند الوصول حسب الجنسية"
      );
      insVt.run(
        "تركيا", "Turkey", "تأشيرة إلكترونية سياحية E-Visa", "VSA-TR-EVSA", "سياحة", 300, 180, 1, 180, 90, "متعددة",
        JSON.stringify(["صورة جواز السفر", "تأشيرة شنغن/أمريكا سارية إن وجدت لبعض الجنسيات"]),
        "إصدار فوري أونلاين خلال دقائق"
      );
      insVt.run(
        "المملكة العربية السعودية", "Saudi Arabia", "تأشيرة عمرة / زيارة شخصية", "VSA-KSA-UMRAH", "عمرة/حج", 450, 300, 3, 90, 30, "سفرة واحدة",
        JSON.stringify(["جواز السفر ساري 6 أشهر", "صورة شخصية", "تأمين طبي معتمد داخل المملكة", "حجز طيران وفندق بمكة/المدينة"]),
        "تأشيرة عمرة إلكترونية عبر منصة نسك"
      );
    }
  } catch (e) {}

  // Seed default Document Numbering configurations if empty (starting at sequence 0)
  try {
    const numCount = (db.prepare("SELECT COUNT(*) as c FROM document_numbering_config").get() as { c: number }).c;
    if (numCount === 0) {
      const insConfig = db.prepare(`
        INSERT INTO document_numbering_config (branch_id, doc_type, prefix, use_year, seq_length, current_seq)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      insConfig.run(1, "invoice", "INV", 1, 5, 0);
      insConfig.run(1, "ticket", "TKT", 1, 5, 0);
      insConfig.run(1, "booking", "RES", 1, 5, 0);
      insConfig.run(1, "visa", "VISA", 1, 5, 0);
      insConfig.run(1, "receipt_voucher", "REC", 1, 5, 0);
      insConfig.run(1, "payment_voucher", "PAY", 1, 5, 0);
      insConfig.run(1, "expense", "EXP", 1, 5, 0);
      insConfig.run(1, "hotel_voucher", "HTL", 1, 5, 0);
      insConfig.run(1, "quotation", "QUO", 1, 5, 0);
      insConfig.run(1, "package", "PKG", 1, 5, 0);
    }
  } catch (e) {
    console.error("Error seeding document numbering config:", e);
  }

  // ────────────────────────────────────────────────────────
  // MODULES 22 - 27: ENTERPRISE GLOBAL TRAVEL ERP EXPANSION
  // GDS Cryptic & PNR Parser, B2B/B2C Portals, BSP IATA, WhatsApp Hub, ATB Printing
  // ────────────────────────────────────────────────────────
  try {
    db.exec(`
      -- Module 22: GDS Cryptic & PNR Parser History
      CREATE TABLE IF NOT EXISTS travel_gds_pnr_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pnr_code TEXT NOT NULL,
        gds_system TEXT NOT NULL DEFAULT 'amadeus', -- 'amadeus', 'sabre', 'galileo', 'ndc'
        raw_text TEXT NOT NULL,
        passenger_name TEXT,
        airline_code TEXT,
        flight_number TEXT,
        route TEXT,
        departure_date TEXT,
        ticket_number TEXT,
        total_fare REAL DEFAULT 0,
        currency TEXT DEFAULT 'SAR',
        parsed_json TEXT,
        imported_booking_id INTEGER REFERENCES travel_bookings(id),
        status TEXT DEFAULT 'parsed', -- 'parsed', 'imported', 'failed'
        created_by TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 23: Corporate Accounts (B2B Portal)
      CREATE TABLE IF NOT EXISTS travel_corporate_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_name TEXT NOT NULL,
        company_name_en TEXT,
        account_code TEXT UNIQUE NOT NULL,
        cr_number TEXT,
        tax_number TEXT,
        contact_person TEXT,
        contact_phone TEXT,
        contact_email TEXT,
        credit_limit REAL DEFAULT 50000,
        current_balance REAL DEFAULT 0,
        payment_terms_days INTEGER DEFAULT 30,
        portal_username TEXT UNIQUE,
        portal_password_hash TEXT,
        policy_max_booking_budget REAL DEFAULT 5000,
        policy_allowed_classes TEXT DEFAULT 'اقتصادية,أعمال',
        policy_require_manager_approval INTEGER DEFAULT 1,
        status TEXT DEFAULT 'active', -- 'active', 'suspended'
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_corporate_employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        corporate_id INTEGER NOT NULL REFERENCES travel_corporate_accounts(id) ON DELETE CASCADE,
        name_ar TEXT NOT NULL,
        name_en TEXT NOT NULL,
        employee_number TEXT NOT NULL,
        department TEXT,
        cost_center TEXT,
        job_title TEXT,
        phone TEXT,
        email TEXT,
        passport_number TEXT,
        passport_expiry TEXT,
        max_budget REAL DEFAULT 3000,
        allowed_class TEXT DEFAULT 'اقتصادية',
        requires_approval INTEGER DEFAULT 1,
        active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_corporate_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_number TEXT UNIQUE NOT NULL,
        corporate_id INTEGER NOT NULL REFERENCES travel_corporate_accounts(id) ON DELETE CASCADE,
        employee_id INTEGER REFERENCES travel_corporate_employees(id),
        passenger_name TEXT NOT NULL,
        service_type TEXT DEFAULT 'flight',
        trip_type TEXT DEFAULT 'round_trip', -- 'one_way', 'round_trip', 'multi_city'
        origin TEXT NOT NULL,
        destination TEXT NOT NULL,
        departure_date TEXT NOT NULL,
        return_date TEXT,
        preferred_class TEXT DEFAULT 'اقتصادية',
        purpose_of_trip TEXT,
        estimated_cost REAL DEFAULT 0,
        actual_cost REAL DEFAULT 0,
        status TEXT DEFAULT 'pending_approval', -- 'pending_approval', 'approved', 'rejected', 'booked', 'cancelled'
        approver_name TEXT,
        approval_notes TEXT,
        approved_at TEXT,
        booking_id INTEGER REFERENCES travel_bookings(id),
        invoice_id INTEGER REFERENCES travel_invoices(id),
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 24: B2C Online Requests & Self-Service Tracking
      CREATE TABLE IF NOT EXISTS travel_b2c_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_code TEXT UNIQUE NOT NULL,
        request_type TEXT NOT NULL, -- 'change_date', 'refund_ticket', 'visa_status_check', 'add_baggage', 'general_inquiry'
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        customer_email TEXT,
        pnr_or_ticket TEXT,
        passport_number TEXT,
        request_details TEXT NOT NULL,
        preferred_new_date TEXT,
        calculated_fees REAL DEFAULT 0,
        status TEXT DEFAULT 'new', -- 'new', 'in_review', 'actioned', 'rejected'
        assigned_agent TEXT,
        agent_response TEXT,
        resolved_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 25: IATA BSP Billing & Settlement Plan Reconciliation
      CREATE TABLE IF NOT EXISTS travel_bsp_periods (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        period_code TEXT UNIQUE NOT NULL, -- e.g. 'BSP-2026-08-P1'
        period_name TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        remittance_date TEXT,
        total_tickets_count INTEGER DEFAULT 0,
        bsp_gross_amount REAL DEFAULT 0,
        bsp_tax_amount REAL DEFAULT 0,
        bsp_commission_amount REAL DEFAULT 0,
        bsp_net_payable REAL DEFAULT 0,
        agency_gross_amount REAL DEFAULT 0,
        agency_net_amount REAL DEFAULT 0,
        variance_amount REAL DEFAULT 0,
        reconciliation_status TEXT DEFAULT 'in_progress', -- 'draft', 'in_progress', 'reconciled', 'settled'
        notes TEXT,
        reconciled_by TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_bsp_tickets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        period_id INTEGER NOT NULL REFERENCES travel_bsp_periods(id) ON DELETE CASCADE,
        ticket_number TEXT NOT NULL,
        airline_code TEXT NOT NULL,
        pnr TEXT,
        passenger_name TEXT,
        issue_date TEXT NOT NULL,
        transaction_type TEXT DEFAULT 'TKTT', -- 'TKTT' (Sale), 'RFND' (Refund), 'EMD' (Ancillary), 'ADMA' (Debit Memo), 'ACMA' (Credit Memo)
        bsp_fare REAL DEFAULT 0,
        bsp_tax REAL DEFAULT 0,
        bsp_commission REAL DEFAULT 0,
        bsp_net REAL DEFAULT 0,
        agency_fare REAL DEFAULT 0,
        agency_net REAL DEFAULT 0,
        variance REAL DEFAULT 0,
        status TEXT DEFAULT 'matched', -- 'matched', 'fare_variance', 'tax_variance', 'missing_in_agency', 'unbilled_in_bsp'
        matched_booking_id INTEGER REFERENCES travel_bookings(id),
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS travel_bsp_memos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        memo_type TEXT NOT NULL, -- 'ADM' (Debit Memo), 'ACM' (Credit Memo)
        memo_number TEXT UNIQUE NOT NULL,
        airline_code TEXT NOT NULL,
        airline_name TEXT NOT NULL,
        ticket_number TEXT,
        pnr TEXT,
        issue_date TEXT NOT NULL,
        amount REAL NOT NULL,
        currency TEXT DEFAULT 'SAR',
        reason_code TEXT,
        reason_description TEXT NOT NULL,
        status TEXT DEFAULT 'received', -- 'received', 'under_dispute', 'accepted', 'airline_waived', 'settled'
        dispute_deadline TEXT,
        dispute_notes TEXT,
        disputed_by TEXT,
        disputed_at TEXT,
        settled_date TEXT,
        journal_entry_id INTEGER REFERENCES journal_entries(id),
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 26: Omni-Channel Notifications & WhatsApp API Hub
      CREATE TABLE IF NOT EXISTS travel_notification_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        template_code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        channel TEXT DEFAULT 'whatsapp', -- 'whatsapp', 'sms', 'email'
        category TEXT DEFAULT 'operations', -- 'flight_reminder', 'ticket_issue', 'visa_update', 'payment_reminder', 'passport_expiry'
        message_body TEXT NOT NULL,
        parameters_json TEXT, -- array of available variables e.g. ["passenger_name", "pnr", "flight_no", "departure_time", "destination"]
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_notification_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel TEXT NOT NULL DEFAULT 'whatsapp',
        recipient_phone TEXT NOT NULL,
        recipient_name TEXT,
        template_code TEXT,
        message_body TEXT NOT NULL,
        entity_type TEXT, -- 'booking', 'visa', 'invoice', 'customer'
        entity_id INTEGER,
        status TEXT DEFAULT 'delivered', -- 'queued', 'sent', 'delivered', 'read', 'failed'
        gateway_message_id TEXT,
        error_message TEXT,
        sent_by TEXT,
        sent_at TEXT DEFAULT (datetime('now', 'localtime')),
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_notification_automations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_trigger TEXT UNIQUE NOT NULL, -- 'flight_24h_reminder', 'flight_delay', 'ticket_issued', 'booking_confirmed', 'visa_ready', 'passport_6m_expiry', 'payment_due_reminder'
        name TEXT NOT NULL,
        channel TEXT DEFAULT 'whatsapp',
        template_id INTEGER REFERENCES travel_notification_templates(id),
        is_enabled INTEGER DEFAULT 1,
        hours_before INTEGER DEFAULT 24,
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS travel_notification_gateways (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider_key TEXT UNIQUE NOT NULL, -- 'whatsapp_meta', 'infobip', 'twilio', 'unifonic', 'smtp_google', 'sendgrid'
        provider_name TEXT NOT NULL,
        channel_types TEXT NOT NULL, -- 'whatsapp', 'sms', 'whatsapp,sms', 'email'
        is_enabled INTEGER DEFAULT 0,
        is_default INTEGER DEFAULT 0,
        api_key TEXT,
        api_secret TEXT,
        base_url TEXT,
        account_id TEXT, -- Account SID, WABA ID, AppSID, etc.
        sender_id TEXT, -- Phone Number ID, Sender Name, From Email
        webhook_verify_token TEXT,
        config_json TEXT, -- custom extra settings in JSON format
        last_test_at TEXT,
        last_test_status TEXT, -- 'success', 'failed', 'not_tested'
        last_test_message TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- Module 27: ATB Boarding Pass & Thermal Ticket Printing Templates
      CREATE TABLE IF NOT EXISTS travel_atb_print_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        template_name TEXT NOT NULL,
        layout_format TEXT DEFAULT 'atb_standard_2part', -- 'atb_standard_2part', 'atb_standard_3part', 'thermal_80mm', 'a4_eticket'
        header_text TEXT DEFAULT 'BOARDING PASS / بطاقة صعود الطائرة',
        company_logo_url TEXT DEFAULT '/omnisystem-logo.png',
        barcode_symbology TEXT DEFAULT 'PDF417', -- 'PDF417', 'AZTEC', 'QR', 'CODE128'
        show_magnetic_stripe_sim INTEGER DEFAULT 1,
        show_baggage_stub INTEGER DEFAULT 1,
        show_seat_gate_box INTEGER DEFAULT 1,
        show_fare_breakdown INTEGER DEFAULT 1,
        disclaimer_text TEXT DEFAULT 'Gate closes 15 minutes before departure. International flights require passport check.',
        is_default INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
    `);

    // Seed Default Notification Templates
    const tplCount = (db.prepare("SELECT COUNT(*) as c FROM travel_notification_templates").get() as { c: number }).c;
    if (tplCount === 0) {
      const insTpl = db.prepare(`
        INSERT INTO travel_notification_templates (template_code, name, channel, category, message_body, parameters_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      insTpl.run(
        "TPL-PRE-FLIGHT-24H",
        "تذكير موعد الرحلة قبل 24 ساعة (WhatsApp)",
        "whatsapp",
        "flight_reminder",
        "مرحباً عزيزنا المسافر {passenger_name} 👋\nنود تذكيركم بموعد رحلتكم رقم {flight_no} المتجهة إلى {destination} غداً بتاريخ {departure_date}.\nموعد الإقلاع: {departure_time}\nرقم الحجز (PNR): {pnr}\nالمقعد: {seat}\nيرجى التواجد في المطار قبل موعد الإقلاع بـ 3 ساعات.\nنتمنى لكم رحلة سعيدة وآمنة مع وكالة أومني فلاي للسفريات ✈️",
        JSON.stringify(["passenger_name", "flight_no", "destination", "departure_date", "departure_time", "pnr", "seat"])
      );
      insTpl.run(
        "TPL-TICKET-ISSUED",
        "إشعار إصدار التذكرة الإلكترونية (WhatsApp)",
        "whatsapp",
        "ticket_issue",
        "عزيزنا {passenger_name}، تم إصدار تذكرتكم بنجاح! 🎟️\nرقم التذكرة: {ticket_number}\nرقم الحجز (PNR): {pnr}\nخط السير: {origin} ⬅️ {destination}\nالناقل: {airline}\nيمكنكم تحميل التذكرة الإلكترونية عبر الرابط:\n{ticket_url}\nشكراً لاختياركم وكالة أومني فلاي 🌟",
        JSON.stringify(["passenger_name", "ticket_number", "pnr", "origin", "destination", "airline", "ticket_url"])
      );
      insTpl.run(
        "TPL-VISA-READY",
        "إشعار صدور التأشيرة وجاهزية الجواز (WhatsApp)",
        "whatsapp",
        "visa_update",
        "بشرى سارة عزيزنا {customer_name}! 🎉\nتمت الموافقة على تأشيرة {country} الخاصة بكم بنجاح، وجواز السفر جاهز للاستلام من فرعنا.\nرقم المعاملة: {visa_code}\nأوقات العمل: من 9 صباحاً حتى 10 مساءً.\nيسعدنا دائماً خدمتكم في وكالة أومني فلاي 🌍",
        JSON.stringify(["customer_name", "country", "visa_code"])
      );
      insTpl.run(
        "TPL-PASSPORT-EXPIRY",
        "تنبيه قرب انتهاء جواز السفر (WhatsApp/SMS)",
        "whatsapp",
        "passport_expiry",
        "عزيزنا {passenger_name}، نود إحاطتكم علماً بأن صلاحية جواز سفركم رقم {passport_no} تنتهي بتاريخ {expiry_date} (أقل من 6 أشهر).\nننصحكم بتجديده لتجنب أي تعثر في حجوزاتكم وسفرياتكم القادمة.\nوكالة أومني فلاي تتمنى لكم دوام التوفيق 🛂",
        JSON.stringify(["passenger_name", "passport_no", "expiry_date"])
      );
    }

    // Seed Notification Automations
    const autoCount = (db.prepare("SELECT COUNT(*) as c FROM travel_notification_automations").get() as { c: number }).c;
    if (autoCount === 0) {
      const insAuto = db.prepare(`
        INSERT INTO travel_notification_automations (event_trigger, name, channel, template_id, is_enabled, hours_before, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      insAuto.run("flight_24h_reminder", "تذكير المسافرين آلياً قبل إقلاع الرحلة بـ 24 ساعة", "whatsapp", 1, 1, 24, "إرسال تلقائي يومياً لجميع المسافرين للرحلات المجدولة");
      insAuto.run("ticket_issued", "إرسال التذكرة الإلكترونية فور تأكيد الإصدار", "whatsapp", 2, 1, 0, "إرسال فوري مع رابط التحميل PDF");
      insAuto.run("booking_confirmed", "إشعار تأكيد الحجز فور تسجيله في النظام", "whatsapp", 2, 1, 0, "إرسال فوري بتفاصيل الـ PNR للعميل");
      insAuto.run("visa_ready", "إشعار العميل فور تحديث حالة التأشيرة إلى صادرة", "whatsapp", 3, 1, 0, "إرسال فوري عند تغيير حالة التأشيرة");
      insAuto.run("passport_6m_expiry", "تنبيه المسافر قبل 6 أشهر من انتهاء صلاحية الجواز", "whatsapp", 4, 1, 4320, "فحص دوري للمسافرين وتنبيههم");
    }

    // Seed Notification Gateways stubs (no fake keys or demo credentials)
    const gwCount = (db.prepare("SELECT COUNT(*) as c FROM travel_notification_gateways").get() as { c: number }).c;
    if (gwCount === 0) {
      const insGw = db.prepare(`
        INSERT INTO travel_notification_gateways (
          provider_key, provider_name, channel_types, is_enabled, is_default,
          api_key, api_secret, base_url, account_id, sender_id, webhook_verify_token,
          config_json, last_test_at, last_test_status, last_test_message
        ) VALUES (?, ?, ?, 0, ?, '', '', ?, '', '', '', ?, null, 'not_tested', 'في انتظار إدخال بيانات الربط الحقيقية')
      `);

      insGw.run("whatsapp_meta", "Meta WhatsApp Cloud API (Official)", "whatsapp", 1, "https://graph.facebook.com/v19.0", JSON.stringify({ api_version: "v19.0", webhook_callback_url: "/api/travel/notifications/webhook/meta" }));
      insGw.run("infobip", "Infobip Multi-Channel API (WhatsApp & SMS)", "whatsapp,sms", 0, "https://api.infobip.com", JSON.stringify({}));
      insGw.run("twilio", "Twilio Communications (SMS & WhatsApp)", "whatsapp,sms", 0, "https://api.twilio.com/2010-04-01", JSON.stringify({}));
      insGw.run("unifonic", "Unifonic Enterprise SMS Gateway (KSA / MENA)", "sms", 0, "https://el.cloud.unifonic.com/rest", JSON.stringify({}));
      insGw.run("smtp_google", "Google Workspace & SMTP Relay (البريد الإلكتروني)", "email", 0, "smtp.gmail.com", JSON.stringify({ host: "smtp.gmail.com", port: 587, secure: false }));
    }

    // Seed Default ATB Print Templates
    const atbCount = (db.prepare("SELECT COUNT(*) as c FROM travel_atb_print_templates").get() as { c: number }).c;
    if (atbCount === 0) {
      const insAtb = db.prepare(`
        INSERT INTO travel_atb_print_templates (template_name, layout_format, header_text, barcode_symbology, show_magnetic_stripe_sim, show_baggage_stub, show_seat_gate_box, show_fare_breakdown, is_default)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insAtb.run("قالب تذكرة وبطاقة صعود معيارية IATA ATB (مقسمة جزأين)", "atb_standard_2part", "BOARDING PASS / بطاقة صعود الطائرة", "PDF417", 1, 1, 1, 1, 1);
      insAtb.run("قالب تذكرة حرارية 80 ملم Thermal POS", "thermal_80mm", "إشعار حجز وتذكرة إلكترونية", "QR", 0, 1, 1, 1, 0);
      insAtb.run("قالب بطاقة صعود كاملة 3 أجزاء IATA ATB (3-Stub)", "atb_standard_3part", "BOARDING PASS & PASSENGER COUPON", "PDF417", 1, 1, 1, 1, 0);
    }

    // ────────────────────────────────────────────────────────
    // NEXT-GEN GLOBAL TRAVEL ERP EXTENSIONS (GAP ANALYSIS ROADMAP)
    // ────────────────────────────────────────────────────────

    // 1️⃣ IATA NDC Protocols & Direct Airline APIs
    db.exec(`
      CREATE TABLE IF NOT EXISTS travel_ndc_gateways (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider_name TEXT NOT NULL,
        airline_code TEXT NOT NULL,
        api_endpoint TEXT NOT NULL,
        ndc_version TEXT DEFAULT '21.3', -- 17.2, 18.1, 21.3
        auth_type TEXT DEFAULT 'oauth2_token', -- 'oauth2_token', 'api_key', 'basic_auth'
        client_id TEXT,
        client_secret TEXT,
        status TEXT DEFAULT 'active', -- 'active', 'inactive', 'testing'
        fee_discount_pct REAL DEFAULT 4.5, -- savings compared to legacy GDS
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_ndc_offers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        offer_id TEXT UNIQUE NOT NULL,
        airline_code TEXT NOT NULL,
        airline_name TEXT NOT NULL,
        origin TEXT NOT NULL,
        destination TEXT NOT NULL,
        departure_time TEXT NOT NULL,
        arrival_time TEXT NOT NULL,
        flight_no TEXT NOT NULL,
        cabin_class TEXT DEFAULT 'Economy',
        base_fare REAL NOT NULL,
        taxes REAL NOT NULL,
        total_fare REAL NOT NULL,
        ndc_savings REAL DEFAULT 0,
        seat_selection_available INTEGER DEFAULT 1,
        baggage_allowance_kg INTEGER DEFAULT 30,
        meal_options TEXT DEFAULT 'حلال، نباتي، خالي من الغلوتين',
        ancillaries_json TEXT,
        status TEXT DEFAULT 'available', -- 'available', 'booked', 'expired'
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_air_mir_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_name TEXT NOT NULL,
        file_type TEXT NOT NULL, -- 'AIR' (Amadeus), 'MIR' (Sabre), 'BFM' (Galileo)
        pnr TEXT NOT NULL,
        ticket_numbers TEXT,
        airline_code TEXT NOT NULL,
        passenger_names TEXT NOT NULL,
        total_amount REAL NOT NULL,
        currency TEXT DEFAULT 'SAR',
        status TEXT DEFAULT 'processed', -- 'processed', 'queued', 'failed'
        parsed_data_json TEXT,
        journal_entry_id INTEGER REFERENCES journal_entries(id),
        processed_at TEXT DEFAULT (datetime('now', 'localtime')),
        error_log TEXT
      );

      CREATE TABLE IF NOT EXISTS travel_air_mir_listeners (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        listener_name TEXT NOT NULL,
        protocol TEXT NOT NULL DEFAULT 'SFTP', -- 'SFTP', 'WEBHOOK', 'LOCAL_WATCHER'
        host TEXT,
        port INTEGER DEFAULT 22,
        remote_path TEXT DEFAULT '/outbox/tickets',
        is_running INTEGER DEFAULT 1,
        last_poll_at TEXT DEFAULT (datetime('now', 'localtime')),
        files_processed_count INTEGER DEFAULT 0
      );

      -- 2️⃣ Multi-Supplier Hotel Aggregators & Dynamic Markup Engine
      CREATE TABLE IF NOT EXISTS travel_hotel_aggregators (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_code TEXT UNIQUE NOT NULL, -- 'hotelbeds', 'webbeds', 'tbo_holidays', 'expedia_eps', 'travco', 'agoda_b2b'
        supplier_name TEXT NOT NULL,
        api_endpoint TEXT NOT NULL,
        api_key TEXT,
        secret_key TEXT,
        is_active INTEGER DEFAULT 1,
        status TEXT DEFAULT 'connected', -- 'connected', 'degraded', 'offline'
        avg_latency_ms INTEGER DEFAULT 120,
        currency TEXT DEFAULT 'USD',
        credit_balance REAL DEFAULT 25000.00
      );

      CREATE TABLE IF NOT EXISTS travel_markup_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rule_name TEXT NOT NULL,
        channel TEXT DEFAULT 'all', -- 'all', 'b2b_gold', 'b2b_platinum', 'b2b_silver', 'b2c_web', 'walk_in'
        service_type TEXT DEFAULT 'all', -- 'all', 'flight', 'hotel', 'visa', 'package', 'transport'
        destination_country TEXT DEFAULT 'all',
        airline_or_chain TEXT DEFAULT 'all',
        markup_type TEXT DEFAULT 'percentage', -- 'percentage', 'fixed_amount'
        markup_value REAL NOT NULL DEFAULT 5.0,
        discount_value REAL DEFAULT 0.0,
        priority INTEGER DEFAULT 1,
        is_active INTEGER DEFAULT 1,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- 3️⃣ Charter & Block Allotment Management (Flights & Hotels)
      CREATE TABLE IF NOT EXISTS travel_charter_blocks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        block_code TEXT UNIQUE NOT NULL,
        block_name TEXT NOT NULL,
        flight_no TEXT NOT NULL,
        airline_code TEXT NOT NULL,
        origin TEXT NOT NULL,
        destination TEXT NOT NULL,
        travel_date TEXT NOT NULL,
        return_date TEXT,
        total_seats_contracted INTEGER NOT NULL,
        buy_rate_per_seat REAL NOT NULL,
        total_contract_cost REAL NOT NULL,
        sell_rate_per_seat REAL NOT NULL,
        seats_sold INTEGER DEFAULT 0,
        seats_held INTEGER DEFAULT 0,
        seats_available INTEGER NOT NULL,
        break_even_seats INTEGER NOT NULL,
        load_factor_pct REAL DEFAULT 0.0,
        season_tag TEXT DEFAULT 'umrah', -- 'hajj', 'umrah', 'summer_holiday', 'eid', 'regular'
        status TEXT DEFAULT 'active', -- 'active', 'closed', 'cancelled'
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_charter_allocations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        block_id INTEGER NOT NULL REFERENCES travel_charter_blocks(id) ON DELETE CASCADE,
        agent_or_client_name TEXT NOT NULL,
        seats_allocated INTEGER NOT NULL,
        seats_confirmed INTEGER DEFAULT 0,
        price_per_seat REAL NOT NULL,
        deposit_paid REAL DEFAULT 0,
        status TEXT DEFAULT 'confirmed', -- 'allocated', 'confirmed', 'released'
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_hotel_allotments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contract_code TEXT UNIQUE NOT NULL,
        hotel_id INTEGER,
        hotel_name TEXT NOT NULL,
        destination_city TEXT NOT NULL,
        check_in_start TEXT NOT NULL,
        check_out_end TEXT NOT NULL,
        room_type TEXT NOT NULL,
        total_rooms_contracted INTEGER NOT NULL,
        buy_rate_per_night REAL NOT NULL,
        sell_rate_per_night REAL NOT NULL,
        auto_release_days INTEGER DEFAULT 7,
        auto_release_date TEXT NOT NULL,
        rooms_sold INTEGER DEFAULT 0,
        rooms_available INTEGER NOT NULL,
        is_released INTEGER DEFAULT 0,
        penalty_after_release REAL DEFAULT 0,
        supplier_id INTEGER,
        status TEXT DEFAULT 'active', -- 'active', 'warning_near_release', 'released', 'completed'
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- 4️⃣ Regional E-Invoicing (ZATCA Phase 2) & Real-Time Multi-Currency FX Engine
      CREATE TABLE IF NOT EXISTS travel_zatca_invoices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_id INTEGER REFERENCES travel_invoices(id),
        invoice_number TEXT UNIQUE NOT NULL,
        invoice_type TEXT DEFAULT 'standard_tax', -- 'standard_tax', 'simplified_tax', 'credit_note', 'debit_note'
        travel_tax_mode TEXT DEFAULT 'agent_commission_only', -- 'agent_commission_only' (15% on markup/fee), 'principal_full_value' (15% on full amount)
        issue_date TEXT NOT NULL,
        issue_time TEXT NOT NULL,
        seller_name TEXT NOT NULL,
        seller_vat_no TEXT NOT NULL,
        buyer_name TEXT NOT NULL,
        buyer_vat_no TEXT,
        total_taxable_amount REAL NOT NULL,
        vat_rate REAL DEFAULT 15.0,
        vat_amount REAL NOT NULL,
        grand_total REAL NOT NULL,
        uuid TEXT NOT NULL,
        previous_invoice_hash TEXT,
        invoice_hash TEXT NOT NULL,
        cryptographic_stamp TEXT NOT NULL,
        qr_code_tlv_base64 TEXT NOT NULL,
        ubl_xml_content TEXT,
        zatca_status TEXT DEFAULT 'cleared', -- 'reported', 'cleared', 'pending', 'rejected'
        zatca_response_msg TEXT DEFAULT 'تم الفحص والاعتماد بنجاح لدى منصة فاتورة (ZATCA Phase 2 Sandbox)',
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_fx_rates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        base_currency TEXT NOT NULL DEFAULT 'SAR',
        target_currency TEXT NOT NULL,
        rate REAL NOT NULL,
        inverse_rate REAL NOT NULL,
        last_updated TEXT DEFAULT (datetime('now', 'localtime')),
        source TEXT DEFAULT 'live_central_bank',
        is_active INTEGER DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS travel_fx_revaluations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        revaluation_date TEXT NOT NULL,
        account_name TEXT NOT NULL,
        currency TEXT NOT NULL,
        foreign_balance REAL NOT NULL,
        old_rate REAL NOT NULL,
        new_rate REAL NOT NULL,
        local_amount_old REAL NOT NULL,
        local_amount_new REAL NOT NULL,
        gain_loss_amount REAL NOT NULL,
        is_posted INTEGER DEFAULT 1,
        journal_entry_id INTEGER REFERENCES journal_entries(id),
        created_by TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      -- 5️⃣ Virtual Credit Cards (VCC) Generator & B2B Settlement Gateway
      CREATE TABLE IF NOT EXISTS travel_vcc_cards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        card_token TEXT UNIQUE NOT NULL,
        card_number_masked TEXT NOT NULL,
        card_holder_name TEXT NOT NULL,
        expiry_month TEXT NOT NULL,
        expiry_year TEXT NOT NULL,
        cvv TEXT NOT NULL,
        currency TEXT DEFAULT 'USD',
        credit_limit REAL NOT NULL,
        amount_charged REAL DEFAULT 0.0,
        balance_available REAL NOT NULL,
        issuer_gateway TEXT DEFAULT 'conferma', -- 'conferma', 'wex', 'mastercard_b2b', 'visa_commercial'
        card_type TEXT DEFAULT 'single_use', -- 'single_use', 'multi_use'
        mcc_restriction TEXT DEFAULT 'all_travel', -- '3000-3299_airlines', '3500-3999_hotels', 'all_travel'
        activation_date TEXT NOT NULL,
        expiration_date TEXT NOT NULL,
        status TEXT DEFAULT 'active', -- 'active', 'exhausted', 'cancelled', 'expired'
        booking_id INTEGER,
        supplier_id INTEGER,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_vcc_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        vcc_id INTEGER NOT NULL REFERENCES travel_vcc_cards(id) ON DELETE CASCADE,
        transaction_ref TEXT UNIQUE NOT NULL,
        merchant_name TEXT NOT NULL,
        merchant_category_code TEXT,
        amount REAL NOT NULL,
        currency TEXT NOT NULL,
        auth_code TEXT NOT NULL,
        status TEXT DEFAULT 'settled', -- 'approved', 'settled', 'declined', 'reversed'
        transaction_date TEXT DEFAULT (datetime('now', 'localtime')),
        notes TEXT
      );

      -- 6️⃣ AI-Powered Smart Itinerary Generator & Day-by-Day Tour Planner
      CREATE TABLE IF NOT EXISTS travel_smart_itineraries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        destination_country TEXT NOT NULL,
        destination_city TEXT NOT NULL,
        duration_days INTEGER NOT NULL,
        duration_nights INTEGER NOT NULL,
        theme TEXT DEFAULT 'family', -- 'honeymoon', 'family', 'adventure', 'cultural_history', 'luxury_relaxation', 'umrah_plus'
        target_audience TEXT DEFAULT 'عائلات، أفراد، مجموعات سياحية',
        base_price REAL NOT NULL DEFAULT 4500,
        currency TEXT DEFAULT 'SAR',
        status TEXT DEFAULT 'published', -- 'draft', 'published', 'archived'
        overview TEXT NOT NULL,
        highlights_json TEXT,
        inclusions_json TEXT,
        exclusions_json TEXT,
        hero_image_url TEXT,
        qr_code_url TEXT,
        created_by TEXT DEFAULT 'مدير البرامج السياحية',
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_itinerary_days (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        itinerary_id INTEGER NOT NULL REFERENCES travel_smart_itineraries(id) ON DELETE CASCADE,
        day_number INTEGER NOT NULL,
        day_title TEXT NOT NULL,
        morning_activity TEXT,
        afternoon_activity TEXT,
        evening_activity TEXT,
        hotel_name TEXT,
        meals_included TEXT DEFAULT 'breakfast', -- 'breakfast', 'lunch', 'dinner', 'bb', 'all'
        transport_type TEXT DEFAULT 'حافلة VIP خاصة مع سائق ومرشد',
        photo_url TEXT,
        notes TEXT
      );
    `);

    // Seed Reference Multi-Currency FX Rates only (no fake invoices, charles, VCCs, or sample itineraries)
    const fxCount = (db.prepare("SELECT COUNT(*) as c FROM travel_fx_rates").get() as { c: number }).c;
    if (fxCount === 0) {
      const insFx = db.prepare(`
        INSERT INTO travel_fx_rates (base_currency, target_currency, rate, inverse_rate, last_updated, source)
        VALUES (?, ?, ?, ?, datetime('now', 'localtime'), ?)
      `);
      insFx.run("SAR", "USD", 0.2667, 3.7500, "البنك المركزي السعودي SAMA");
      insFx.run("SAR", "EUR", 0.2450, 4.0816, "البنك المركزي الأوروبي ECB");
      insFx.run("SAR", "AED", 0.9792, 1.0212, "أسعار الصرف الرسمية الخليجية");
      insFx.run("SAR", "GBP", 0.2105, 4.7505, "بنك إنجلترا المركزي");
      insFx.run("SAR", "KWD", 0.0818, 12.2249, "بنك الكويت المركزي");
      insFx.run("SAR", "EGP", 13.0200, 0.0768, "البنك المركزي المصري");
      insFx.run("SAR", "TRY", 9.1500, 0.1093, "البنك المركزي التركي");
    }
  } catch (e) {
    console.error("Error creating Enterprise Travel Extension Tables:", e);
  }

  // ────────────────────────────────────────────────────────
  // ENHANCED INVENTORY SYSTEM TABLES & MIGRATIONS
  // ────────────────────────────────────────────────────────
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS purchase_returns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        return_number TEXT UNIQUE NOT NULL,
        supplier_id INTEGER REFERENCES suppliers(id),
        supplier_name TEXT NOT NULL,
        purchase_order_id INTEGER REFERENCES purchase_orders(id),
        invoice_id INTEGER REFERENCES purchase_invoices(id),
        invoice_number TEXT,
        return_date TEXT,
        total_amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'approved', -- 'approved', 'cancelled'
        notes TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        cancelled_at TEXT,
        cancelled_by TEXT,
        cancel_reason TEXT
      );

      CREATE TABLE IF NOT EXISTS purchase_return_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        return_id INTEGER NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
        product_id INTEGER REFERENCES products(id),
        product_name TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 1,
        unit_price REAL NOT NULL DEFAULT 0,
        total_price REAL NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS internal_stock_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_number TEXT UNIQUE NOT NULL,
        branch_id INTEGER DEFAULT 1,
        requesting_department TEXT NOT NULL,
        target_warehouse_id TEXT DEFAULT 'wh-main',
        target_warehouse_name TEXT DEFAULT 'المخزن الرئيسي',
        status TEXT NOT NULL DEFAULT 'pending_approval', -- 'pending_approval', 'approved', 'preparing', 'issued', 'received', 'cancelled'
        notes TEXT,
        requested_by TEXT NOT NULL,
        approved_by TEXT,
        prepared_by TEXT,
        issued_by TEXT,
        received_by TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS internal_stock_request_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER NOT NULL REFERENCES internal_stock_requests(id) ON DELETE CASCADE,
        product_id INTEGER REFERENCES products(id),
        product_name TEXT NOT NULL,
        requested_qty REAL NOT NULL DEFAULT 1,
        approved_qty REAL,
        issued_qty REAL,
        unit TEXT DEFAULT 'حبة',
        unit_cost REAL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS stock_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        batch_number TEXT NOT NULL,
        expiry_date TEXT,
        quantity REAL NOT NULL DEFAULT 0,
        unit_cost REAL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
    `);
  } catch (e) {
    console.error("Error creating enhanced inventory tables:", e);
  }

  // Add cancellation, status & expiry columns to existing inventory tables
  const inventoryAlterations = [
    ["stock_issue_vouchers", "status", "TEXT DEFAULT 'approved'"],
    ["stock_issue_vouchers", "cancelled_at", "TEXT"],
    ["stock_issue_vouchers", "cancelled_by", "TEXT"],
    ["stock_issue_vouchers", "cancel_reason", "TEXT"],

    ["stock_return_vouchers", "status", "TEXT DEFAULT 'approved'"],
    ["stock_return_vouchers", "cancelled_at", "TEXT"],
    ["stock_return_vouchers", "cancelled_by", "TEXT"],
    ["stock_return_vouchers", "cancel_reason", "TEXT"],

    ["stock_transfers", "cancelled_at", "TEXT"],
    ["stock_transfers", "cancelled_by", "TEXT"],
    ["stock_transfers", "cancel_reason", "TEXT"],

    ["stocktakes", "cancelled_at", "TEXT"],
    ["stocktakes", "cancelled_by", "TEXT"],
    ["stocktakes", "cancel_reason", "TEXT"],

    ["stock_waste_records", "status", "TEXT DEFAULT 'approved'"],
    ["stock_waste_records", "cancelled_at", "TEXT"],
    ["stock_waste_records", "cancelled_by", "TEXT"],
    ["stock_waste_records", "cancel_reason", "TEXT"],

    ["products", "batch_number", "TEXT"],
    ["products", "expiry_date", "TEXT"],
    ["products", "min_stock", "INTEGER DEFAULT 10"],
    ["products", "max_stock", "INTEGER DEFAULT 1000"],
    ["products", "unit", "TEXT DEFAULT 'حبة'"],
    ["products", "multi_units", "TEXT"],
    ["products", "supplier_id", "INTEGER DEFAULT 1"],
    ["products", "supplier_name", "TEXT"],
    ["products", "warehouse_id", "INTEGER DEFAULT 1"],
    ["products", "warehouse_name", "TEXT DEFAULT 'المخزن الرئيسي'"],
    ["products", "image_url", "TEXT"],
    ["products", "tax_rate", "REAL DEFAULT 15.0"],
    ["products", "is_sellable", "INTEGER DEFAULT 1"],
    ["products", "show_in_pos", "INTEGER DEFAULT 1"],
    ["products", "item_type", "TEXT DEFAULT 'sellable'"]
  ];

  for (const [table, col, type] of inventoryAlterations) {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); } catch {}
  }

  // Purchase Orders alterations for comprehensive procurement lifecycle
  const poAlterations = [
    ["purchase_orders", "pr_id", "INTEGER REFERENCES purchase_requests(id)"],
    ["purchase_orders", "branch_id", "INTEGER DEFAULT 1"],
    ["purchase_orders", "warehouse_id", "INTEGER DEFAULT 1"],
    ["purchase_orders", "order_date", "TEXT"],
    ["purchase_orders", "expected_delivery_date", "TEXT"],
    ["purchase_orders", "subtotal", "REAL DEFAULT 0"],
    ["purchase_orders", "discount", "REAL DEFAULT 0"],
    ["purchase_orders", "tax", "REAL DEFAULT 0"],
    ["purchase_orders", "shipping_cost", "REAL DEFAULT 0"],
    ["purchase_orders", "payment_terms", "TEXT DEFAULT 'نقداً'"],
    ["purchase_orders", "delivery_terms", "TEXT"],
    ["purchase_orders", "approval_tier", "TEXT DEFAULT 'branch'"],
    ["purchase_orders", "approved_by", "TEXT"],
    ["purchase_orders", "approved_at", "TEXT"],
    ["purchase_orders", "shipment_status", "TEXT DEFAULT 'created'"]
  ];
  for (const [table, col, type] of poAlterations) {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); } catch {}
  }


  // ────────────────────────────────────────────────────────
  // OMNI ERP INTEGRATION MIGRATIONS (BRANCHES, CURRENCIES, SESSIONS)
  // ────────────────────────────────────────────────────────
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS currencies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        symbol TEXT NOT NULL,
        fraction TEXT,
        type TEXT NOT NULL, -- 'local' or 'foreign'
        exchange_rate REAL NOT NULL DEFAULT 1.0,
        active INTEGER NOT NULL DEFAULT 1
      );
    `);
    const curCount = (db.prepare("SELECT COUNT(*) as c FROM currencies").get() as { c: number }).c;
    if (curCount === 0) {
      db.prepare("INSERT INTO currencies (name, symbol, fraction, type, exchange_rate) VALUES (?,?,?,?,?)").run("ريال يمني", "YER", "فلس", "local", 1.0);
      db.prepare("INSERT INTO currencies (name, symbol, fraction, type, exchange_rate) VALUES (?,?,?,?,?)").run("ريال سعودي", "SAR", "هللة", "foreign", 0.27);
      db.prepare("INSERT INTO currencies (name, symbol, fraction, type, exchange_rate) VALUES (?,?,?,?,?)").run("دولار أمريكي", "USD", "سنت", "foreign", 1.0);
      db.prepare("INSERT INTO currencies (name, symbol, fraction, type, exchange_rate) VALUES (?,?,?,?,?)").run("دينار أردني", "JOD", "قرش", "foreign", 0.71);
    }
    try { db.exec("ALTER TABLE currencies ADD COLUMN decimal_places INTEGER DEFAULT 2"); } catch {}
    try { db.exec("ALTER TABLE currencies ADD COLUMN flag TEXT DEFAULT '🌐'"); } catch {}
  } catch (e) {
    console.error("Error creating currencies:", e);
  }

  const branchCols = [
    ["company_id", "INTEGER DEFAULT 1"],
    ["company_name", "TEXT DEFAULT 'شركة عماد عقلان'"],
    ["foreign_name", "TEXT DEFAULT 'Emad Aqlaan Co.'"],
    ["branch_foreign_name", "TEXT DEFAULT 'Main Branch'"],
    ["group_id", "INTEGER DEFAULT 1"],
    ["header_1", "TEXT"],
    ["header_2", "TEXT"],
    ["header_3", "TEXT"],
    ["header_1_foreign", "TEXT"],
    ["header_2_foreign", "TEXT"],
    ["header_3_foreign", "TEXT"],
    ["tax_id", "TEXT"],
    ["tax_rate", "REAL DEFAULT 15"],
    ["commercial_reg", "TEXT"],
    ["lat", "TEXT"],
    ["long", "TEXT"],
    ["city", "TEXT"],
    ["street", "TEXT"],
    ["building", "TEXT"],
    ["code", "TEXT"],
    ["email", "TEXT"],
    ["manager_name", "TEXT"]
  ];
  for (const [col, type] of branchCols) {
    try { db.exec(`ALTER TABLE branches ADD COLUMN ${col} ${type}`); } catch {}
  }

  // Active Sessions & Audit list for ERP
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS erp_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        device_name TEXT NOT NULL,
        login_time TEXT NOT NULL,
        logout_time TEXT,
        status TEXT NOT NULL DEFAULT 'نشط',
        branch_id INTEGER DEFAULT 1,
        language TEXT DEFAULT 'عربي'
      );
    `);
  } catch (e) {}

  // Role Permissions table for customizable granular access control
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS role_permissions (
        role TEXT PRIMARY KEY,
        can_void_bills INTEGER NOT NULL DEFAULT 0,
        can_view_cost INTEGER NOT NULL DEFAULT 0,
        can_change_currencies INTEGER NOT NULL DEFAULT 0,
        can_approve_returns INTEGER NOT NULL DEFAULT 0,
        can_open_close_safe INTEGER NOT NULL DEFAULT 0,
        can_transfer_funds INTEGER NOT NULL DEFAULT 0,
        can_edit_products INTEGER NOT NULL DEFAULT 0,
        can_delete_orders INTEGER NOT NULL DEFAULT 0
      );
    `);
    const permCount = (db.prepare("SELECT COUNT(*) as c FROM role_permissions").get() as { c: number }).c;
    if (permCount === 0) {
      db.prepare(`INSERT INTO role_permissions (role, can_void_bills, can_view_cost, can_change_currencies, can_approve_returns, can_open_close_safe, can_transfer_funds, can_edit_products, can_delete_orders) VALUES (?, 1, 1, 1, 1, 1, 1, 1, 1)`).run("developer");
      db.prepare(`INSERT INTO role_permissions (role, can_void_bills, can_view_cost, can_change_currencies, can_approve_returns, can_open_close_safe, can_transfer_funds, can_edit_products, can_delete_orders) VALUES (?, 1, 1, 1, 1, 1, 1, 1, 1)`).run("admin");
      db.prepare(`INSERT INTO role_permissions (role, can_void_bills, can_view_cost, can_change_currencies, can_approve_returns, can_open_close_safe, can_transfer_funds, can_edit_products, can_delete_orders) VALUES (?, 0, 1, 0, 0, 1, 1, 0, 0)`).run("accountant");
      db.prepare(`INSERT INTO role_permissions (role, can_void_bills, can_view_cost, can_change_currencies, can_approve_returns, can_open_close_safe, can_transfer_funds, can_edit_products, can_delete_orders) VALUES (?, 0, 0, 0, 0, 1, 0, 0, 0)`).run("cashier");
    }
  } catch (e) {
    console.error("Error creating role_permissions table:", e);
  }

  // Comprehensive Accounting Tables (OmniFinance)
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS bank_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bank_name TEXT NOT NULL,
        account_number TEXT NOT NULL,
        iban TEXT,
        swift TEXT,
        balance REAL NOT NULL DEFAULT 0.0,
        currency TEXT NOT NULL DEFAULT 'ريال',
        branch_id INTEGER DEFAULT 1,
        notes TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS inter_account_transfers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transfer_number TEXT UNIQUE NOT NULL,
        transfer_date TEXT NOT NULL,
        from_type TEXT NOT NULL, -- 'safe' or 'bank'
        from_id INTEGER NOT NULL,
        from_name TEXT NOT NULL,
        to_type TEXT NOT NULL, -- 'safe' or 'bank'
        to_id INTEGER NOT NULL,
        to_name TEXT NOT NULL,
        amount REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'ريال',
        notes TEXT,
        journal_entry_id INTEGER REFERENCES journal_entries(id),
        created_by TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS fixed_assets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL, -- 'أجهزة ومعدات', 'وسائل نقل', 'أثاث وديكور', 'مباني وعقارات'
        purchase_date TEXT NOT NULL,
        purchase_cost REAL NOT NULL DEFAULT 0.0,
        salvage_value REAL NOT NULL DEFAULT 0.0,
        useful_life_years INTEGER NOT NULL DEFAULT 5,
        accumulated_depreciation REAL NOT NULL DEFAULT 0.0,
        net_book_value REAL NOT NULL DEFAULT 0.0,
        branch_id INTEGER DEFAULT 1,
        location TEXT,
        responsible_person TEXT,
        status TEXT NOT NULL DEFAULT 'active', -- 'active', 'sold', 'scrapped'
        account_code TEXT DEFAULT '12100',
        accum_depr_account_code TEXT DEFAULT '12200',
        depr_expense_account_code TEXT DEFAULT '61500',
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS asset_depreciations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fixed_asset_id INTEGER NOT NULL REFERENCES fixed_assets(id) ON DELETE CASCADE,
        asset_name TEXT NOT NULL,
        period_date TEXT NOT NULL,
        depreciation_amount REAL NOT NULL,
        accumulated_total REAL NOT NULL,
        net_book_value_after REAL NOT NULL,
        journal_entry_id INTEGER REFERENCES journal_entries(id),
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS recurring_expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        amount REAL NOT NULL,
        frequency TEXT NOT NULL DEFAULT 'monthly', -- 'monthly', 'quarterly', 'yearly'
        next_due_date TEXT NOT NULL,
        safe_id INTEGER REFERENCES safes(id),
        bank_account_id INTEGER REFERENCES bank_accounts(id),
        cost_center_id INTEGER,
        auto_generate INTEGER NOT NULL DEFAULT 1,
        active INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS bank_reconciliations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reconciliation_number TEXT UNIQUE NOT NULL,
        bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
        bank_name TEXT NOT NULL,
        statement_date TEXT NOT NULL,
        statement_balance REAL NOT NULL DEFAULT 0.0,
        book_balance REAL NOT NULL DEFAULT 0.0,
        difference REAL NOT NULL DEFAULT 0.0,
        status TEXT NOT NULL DEFAULT 'completed', -- 'draft', 'completed'
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS bank_reconciliation_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reconciliation_id INTEGER NOT NULL REFERENCES bank_reconciliations(id) ON DELETE CASCADE,
        transaction_date TEXT NOT NULL,
        description TEXT NOT NULL,
        amount REAL NOT NULL,
        type TEXT NOT NULL, -- 'deposit', 'withdrawal'
        is_matched INTEGER NOT NULL DEFAULT 1,
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS cost_centers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        branch_id INTEGER DEFAULT 1,
        notes TEXT,
        active INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS fiscal_periods (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        period_code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open', -- 'open', 'closed'
        closed_at TEXT,
        closed_by TEXT,
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS safe_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_number TEXT UNIQUE NOT NULL,
        safe_id INTEGER NOT NULL REFERENCES safes(id),
        safe_name TEXT NOT NULL,
        date TEXT NOT NULL,
        user_id INTEGER,
        user_name TEXT NOT NULL,
        amount REAL NOT NULL,
        currency TEXT DEFAULT 'ريال',
        statement TEXT NOT NULL,
        reference_number TEXT,
        operation_type TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_commissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        commission_code TEXT UNIQUE NOT NULL,
        commission_type TEXT NOT NULL, -- 'airline', 'hotel', 'supplier', 'employee', 'agent', 'branch'
        entity_id INTEGER,
        entity_name TEXT NOT NULL,
        reference_type TEXT DEFAULT 'booking',
        reference_id TEXT,
        reference_number TEXT,
        currency TEXT DEFAULT 'ريال',
        expected_amount REAL DEFAULT 0,
        received_amount REAL DEFAULT 0,
        due_amount REAL DEFAULT 0,
        paid_amount REAL DEFAULT 0,
        difference REAL DEFAULT 0,
        status TEXT DEFAULT 'pending', -- 'pending', 'partially_received', 'received', 'paid', 'settled'
        due_date TEXT,
        payment_date TEXT,
        notes TEXT,
        user_name TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS currency_rates_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        currency_id INTEGER REFERENCES currencies(id),
        currency_code TEXT NOT NULL,
        rate REAL NOT NULL,
        effective_date TEXT NOT NULL,
        notes TEXT,
        user_name TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS currency_revaluations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        revaluation_number TEXT UNIQUE NOT NULL,
        revaluation_date TEXT NOT NULL,
        currency_id INTEGER REFERENCES currencies(id),
        currency_code TEXT NOT NULL,
        old_rate REAL NOT NULL,
        new_rate REAL NOT NULL,
        total_gain_loss REAL DEFAULT 0,
        notes TEXT,
        user_name TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
    `);
  } catch (e) {
    console.error("Error creating OmniFinance tables:", e);
  }

  // Column alterations for accounting, permissions & employee commission compatibility
  const acctAlterations = [
    ["vouchers", "bank_account_id", "INTEGER REFERENCES bank_accounts(id)"],
    ["vouchers", "cost_center_id", "INTEGER REFERENCES cost_centers(id)"],
    ["journal_entries", "status", "TEXT DEFAULT 'posted'"],
    ["journal_entries", "is_reversed", "INTEGER DEFAULT 0"],
    ["journal_entries", "reversal_of_id", "INTEGER REFERENCES journal_entries(id)"],
    ["journal_entries", "user_id", "INTEGER REFERENCES users(id)"],
    ["journal_entry_lines", "cost_center_id", "INTEGER REFERENCES cost_centers(id)"],
    ["expenses", "cost_center_id", "INTEGER REFERENCES cost_centers(id)"],
    ["expenses", "bank_account_id", "INTEGER REFERENCES bank_accounts(id)"],
    ["expenses", "is_recurring", "INTEGER DEFAULT 0"],
    ["expenses", "account_id", "INTEGER REFERENCES accounts(id)"],
    ["expenses", "branch_id", "INTEGER DEFAULT 1"],
    ["expenses", "employee_id", "INTEGER REFERENCES hr_employees(id)"],
    ["expenses", "attachment_url", "TEXT"],
    ["expenses", "currency", "TEXT DEFAULT 'ريال'"],
    ["expenses", "safe_id", "INTEGER REFERENCES safes(id)"],

    ["users", "perm_view", "INTEGER DEFAULT 1"],
    ["users", "perm_add", "INTEGER DEFAULT 1"],
    ["users", "perm_edit", "INTEGER DEFAULT 1"],
    ["users", "perm_delete", "INTEGER DEFAULT 1"],
    ["users", "perm_print", "INTEGER DEFAULT 1"],
    ["users", "perm_export", "INTEGER DEFAULT 1"],
    ["users", "perm_approve", "INTEGER DEFAULT 1"],
    ["users", "perm_cancel", "INTEGER DEFAULT 1"],
    ["users", "perm_refund", "INTEGER DEFAULT 1"],
    ["users", "perm_edit_prices", "INTEGER DEFAULT 1"],
    ["users", "perm_view_profits", "INTEGER DEFAULT 1"],
    ["users", "perm_view_costs", "INTEGER DEFAULT 1"],
    ["users", "allowed_modules", "TEXT DEFAULT NULL"],

    ["hr_employees", "branch_id", "INTEGER DEFAULT 1"],
    ["hr_employees", "job_title", "TEXT DEFAULT 'مُنسق سياحة وقاطع تذاكر'"],
    ["hr_employees", "commission_rate", "REAL DEFAULT 5.0"],
    ["hr_employees", "commission_basis", "TEXT DEFAULT 'sales_value'"],
    ["hr_employees", "sales_target", "REAL DEFAULT 50000.0"],

    ["accounts", "name_en", "TEXT"],
    ["accounts", "tax_account", "TEXT"],
    ["accounts", "currency", "TEXT DEFAULT 'YER'"],
    ["accounts", "is_parent", "INTEGER DEFAULT 0"],
    ["accounts", "stop_dealing", "INTEGER DEFAULT 0"],
    ["accounts", "auto_add", "INTEGER DEFAULT 1"],
    ["accounts", "level", "INTEGER DEFAULT 1"],
    ["accounts", "notes", "TEXT"],
    ["safes", "account_code", "TEXT"],
    ["customers", "account_code", "TEXT"],
    ["customers", "id_image_url", "TEXT"],
    ["customers", "phone_verified", "INTEGER DEFAULT 0"],
    ["customers", "password_hash", "TEXT"]
  ];
  for (const [table, col, type] of acctAlterations) {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); } catch {}
  }

  // Account Currencies, Safes Linkages, Customers Linkages tables
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS account_currencies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        currency_id INTEGER REFERENCES currencies(id),
        currency_code TEXT NOT NULL,
        currency_name TEXT NOT NULL,
        min_balance REAL DEFAULT 0,
        max_balance REAL DEFAULT 100000000,
        exchange_rate REAL DEFAULT 1.0,
        is_primary INTEGER DEFAULT 0,
        active INTEGER DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS account_safes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        safe_id INTEGER NOT NULL REFERENCES safes(id) ON DELETE CASCADE,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        UNIQUE(account_id, safe_id)
      );

      CREATE TABLE IF NOT EXISTS account_customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        UNIQUE(account_id, customer_id)
      );
    `);
  } catch (e) {
    console.error("Error creating account relational tables:", e);
  }

  // Remove legacy hardcoded demo safe_transactions if untouched (never inject fake data)
  try {
    db.prepare(`
      DELETE FROM safe_transactions
      WHERE user_id IS NULL
        AND transaction_number IN ('TRX-SAF-001','TRX-SAF-002','TRX-SAF-003','TRX-SAF-004','TRX-SAF-005','TRX-SAF-006','TRX-SAF-007')
        AND date LIKE '2026-08-%'
        AND reference_number IN ('OPEN-001','INV-TRV-2026-001','EXP-1029','TRF-882','DEP-901','WTH-302','ADJ-004')
    `).run();
  } catch (e) {
    console.error("Error cleaning legacy demo safe transactions:", e);
  }

  // Seed default fiscal periods if empty
  try {
    const fpCount = (db.prepare("SELECT COUNT(*) as c FROM fiscal_periods").get() as { c: number }).c;
    if (fpCount === 0) {
      const currentYear = new Date().getFullYear();
      db.prepare("INSERT INTO fiscal_periods (period_code, name, start_date, end_date, status) VALUES (?, ?, ?, ?, ?)")
        .run(`FY-${currentYear}`, `السنة المالية ${currentYear}`, `${currentYear}-01-01`, `${currentYear}-12-31`, "open");
    }
  } catch (e) {}

  // Seed Chart of Accounts (COA) for Travel & Tourism ERP
  try {
    const accCount = (db.prepare("SELECT COUNT(*) as c FROM accounts").get() as { c: number }).c;
    if (accCount === 0) {
      const standardAccounts = [
        // Assets (10000)
        { code: "10000", name: "الأصول", type: "asset", parent_code: null },
        { code: "11000", name: "الأصول المتداولة", type: "asset", parent_code: "10000" },
        { code: "11100", name: "الصندوق الرئيسي لوكالة السفر", type: "asset", parent_code: "11000" },
        { code: "11101", name: "صندوق موظف الحجوزات والتذاكر", type: "asset", parent_code: "11000" },
        { code: "11200", name: "الذمم المدينة (عملاء وشركات السياحة)", type: "asset", parent_code: "11000" },
        { code: "11300", name: "أرصدة الشحن لدى خطوط الطيران وموردي GDS", type: "asset", parent_code: "11000" },
        
        // Liabilities (20000)
        { code: "20000", name: "الالتزامات", type: "liability", parent_code: null },
        { code: "21000", name: "الالتزامات المتداولة", type: "liability", parent_code: "20000" },
        { code: "21100", name: "الذمم الدائنة (شركات الطيران والفنادق والموردين)", type: "liability", parent_code: "21000" },
        { code: "21200", name: "رواتب وعمولات موظفي السفر المستحقة", type: "liability", parent_code: "21000" },
        
        // Equity (30000)
        { code: "30000", name: "حقوق الملكية", type: "equity", parent_code: null },
        { code: "31000", name: "رأس المال المعتمد للوكالة", type: "equity", parent_code: "30000" },
        { code: "32000", name: "الأرباح والخسائر المبقاة", type: "equity", parent_code: "30000" },
        
        // Revenue (40000)
        { code: "40000", name: "الإيرادات السياحية", type: "revenue", parent_code: null },
        { code: "41000", name: "إيرادات مبيعات تذاكر الطيران", type: "revenue", parent_code: "40000" },
        { code: "42000", name: "إيرادات حجوزات الفنادق والمنتجعات", type: "revenue", parent_code: "40000" },
        { code: "43000", name: "إيرادات معاملات وخدمات التأشيرات", type: "revenue", parent_code: "40000" },
        { code: "44000", name: "إيرادات البرامج السياحية والنقل والتأمين", type: "revenue", parent_code: "40000" },
        { code: "45000", name: "إيرادات العمولات والحوافز من الموردين", type: "revenue", parent_code: "40000" },
        
        // Cost of Sales (50000)
        { code: "50000", name: "تكلفة الخدمات السياحية المباعة", type: "cogs", parent_code: null },
        { code: "51000", name: "تكلفة تذاكر الطيران المباشرة", type: "cogs", parent_code: "50000" },
        { code: "52000", name: "تكلفة حجوزات الفنادق المباشرة", type: "cogs", parent_code: "50000" },
        { code: "53000", name: "تكلفة رسوم السفارات والتأشيرات", type: "cogs", parent_code: "50000" },
        
        // Expenses (60000)
        { code: "60000", name: "المصروفات التشغيلية والإدارية", type: "expense", parent_code: null },
        { code: "61000", name: "المصاريف التشغيلية ورسوم أنظمة الحجز GDS", type: "expense", parent_code: "60000" },
        { code: "62000", name: "مصروف تسويق وإعلانات الرحلات السياحية", type: "expense", parent_code: "60000" },
        { code: "63000", name: "مصروف الرواتب وعمولات موظفي المبيعات", type: "expense", parent_code: "60000" }
      ];

      const stmt = db.prepare("INSERT INTO accounts (code, name, type, parent_code, balance) VALUES (?, ?, ?, ?, 0.0)");
      for (const acc of standardAccounts) {
        stmt.run(acc.code, acc.name, acc.type, acc.parent_code);
      }
    }
  } catch (e) {
    console.error("Error seeding chart of accounts:", e);
  }

  // Seed default subaccounts for 11200 and 21100 if none exist
  try {
    const hasSub11200 = db.prepare("SELECT COUNT(*) as c FROM accounts WHERE parent_code = '11200'").get() as any;
    if (hasSub11200 && hasSub11200.c === 0) {
      const stmt = db.prepare("INSERT INTO accounts (code, name, type, parent_code, balance, active) VALUES (?, ?, ?, ?, 0.0, 1)");
      stmt.run("11201", "حساب العملاء المباشرين للمكتب (عملاء مباشرين)", "asset", "11200");
      stmt.run("11202", "حساب عملاء الشركات والجهات السياحية", "asset", "11200");
    }
    const hasSub21100 = db.prepare("SELECT COUNT(*) as c FROM accounts WHERE parent_code = '21100'").get() as any;
    if (hasSub21100 && hasSub21100.c === 0) {
      const stmt = db.prepare("INSERT INTO accounts (code, name, type, parent_code, balance, active) VALUES (?, ?, ?, ?, 0.0, 1)");
      stmt.run("21101", "حساب المكاتب والوكالات الوسيطة الشريكة", "liability", "21100");
      stmt.run("21102", "حساب موردي ووسطاء الخدمات السياحية", "liability", "21100");
    }
  } catch (e) {
    console.error("Error seeding default sub-accounts for 11200 and 21100:", e);
  }

  try {
    db.exec("ALTER TABLE accounts ADD COLUMN opening_debit REAL DEFAULT 0.0");
  } catch (e) {}
  try {
    db.exec("ALTER TABLE accounts ADD COLUMN opening_credit REAL DEFAULT 0.0");
  } catch (e) {}

  // Create views for compatibility with reports and queries
  try {
    db.exec(`
      CREATE VIEW IF NOT EXISTS cashier_shifts AS
      SELECT id, user_id, user_name, start_time, end_time, starting_cash, cash_sales, card_sales, withdrawals, deposits, actual_cash, difference as variance, status
      FROM cash_shifts;
    `);
  } catch (e) {}

  try {
    db.exec(`
      CREATE VIEW IF NOT EXISTS waste_records AS
      SELECT id, waste_number, warehouse_name, product_name, product_id, quantity, unit, unit_cost as cost, total_cost, reason, notes, created_at as waste_date, user_id, status
      FROM stock_waste_records;
    `);
  } catch (e) {}

  // Update existing settings if old defaults exist
  try {
    db.prepare("UPDATE settings SET value = 'وكالة أومني فلاي للسفريات والسياحة (OmniFly Pro)' WHERE key = 'businessName' AND (value = 'مطعم إتقان' OR value = 'مخابز الشام')").run();
    db.prepare("UPDATE settings SET value = 'نتمنى لكم رحلة ممتعة وسعيدة مع وكالة أومني فلاي - يسعدنا خدمتكم دائماً' WHERE key = 'receiptMessage' AND (value LIKE '%زيارتكم%' OR value LIKE '%جودة الخبز%')").run();
  } catch {}

  // Module: Public Customer Travel Website & CMS Tables
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS website_settings (
        id INTEGER PRIMARY KEY,
        site_name TEXT DEFAULT 'OmniFly Pro',
        site_slogan TEXT DEFAULT 'بوابتكم المتكاملة لحجوزات الطيران والفنادق والتأشيرات وخدمات السفر',
        phone TEXT DEFAULT '',
        whatsapp TEXT DEFAULT '',
        email TEXT DEFAULT '',
        address TEXT DEFAULT '',
        hero_title TEXT DEFAULT 'سافر بكل راحة وأمان..',
        hero_subtitle TEXT DEFAULT 'حجوزات طيران، فنادق، باقات سياحية وتأشيرات سفر بكل سرعة وسهولة.',
        rides_enabled INTEGER DEFAULT 1,
        flight_enabled INTEGER DEFAULT 1,
        hotel_enabled INTEGER DEFAULT 1,
        packages_enabled INTEGER DEFAULT 1,
        visas_enabled INTEGER DEFAULT 1,
        bus_enabled INTEGER DEFAULT 1,
        insurance_enabled INTEGER DEFAULT 1,
        flight_markup_val REAL DEFAULT 0,
        flight_markup_type TEXT DEFAULT 'percent',
        hotel_markup_val REAL DEFAULT 0,
        hotel_markup_type TEXT DEFAULT 'percent',
        package_markup_val REAL DEFAULT 0,
        package_markup_type TEXT DEFAULT 'percent',
        payment_card_enabled INTEGER DEFAULT 1,
        payment_bank_enabled INTEGER DEFAULT 1,
        payment_cash_enabled INTEGER DEFAULT 1,
        bank_name TEXT DEFAULT '',
        bank_iban TEXT DEFAULT '',
        bank_account_name TEXT DEFAULT '',
        promo_code TEXT DEFAULT '',
        promo_discount_percent REAL DEFAULT 0,
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS website_custom_services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT,
        price REAL NOT NULL,
        badge TEXT,
        car_type TEXT,
        duration TEXT,
        features TEXT,
        origin TEXT,
        destination TEXT,
        is_active INTEGER DEFAULT 1,
        sort_order INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS website_online_bookings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_ref TEXT UNIQUE NOT NULL,
        service_type TEXT NOT NULL,
        service_title TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        customer_email TEXT,
        passport_number TEXT,
        nationality TEXT,
        origin TEXT,
        destination TEXT,
        departure_date TEXT,
        return_date TEXT,
        passengers_count INTEGER DEFAULT 1,
        passengers_details TEXT,
        total_amount REAL NOT NULL,
        currency TEXT DEFAULT 'SAR',
        payment_method TEXT DEFAULT 'credit_card',
        payment_status TEXT DEFAULT 'pending',
        booking_status TEXT DEFAULT 'confirmed',
        pnr TEXT,
        notes TEXT,
        bank_receipt_ref TEXT,
        customer_id INTEGER,
        invoice_id INTEGER,
        journal_entry_id INTEGER,
        approved_by INTEGER,
        approved_by_name TEXT,
        approved_at TEXT,
        rejected_reason TEXT,
        whatsapp_log_id INTEGER,
        whatsapp_scheduled_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS website_inquiries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT,
        service_interest TEXT,
        message TEXT NOT NULL,
        status TEXT DEFAULT 'new',
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS website_promotions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        subtitle TEXT,
        badge TEXT,
        discount_text TEXT,
        image_url TEXT,
        link_url TEXT,
        is_active INTEGER DEFAULT 1,
        sort_order INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE IF NOT EXISTS website_theme_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id INTEGER NOT NULL DEFAULT 1,
        snapshot_name TEXT NOT NULL,
        config_json TEXT NOT NULL,
        action_type TEXT NOT NULL DEFAULT 'publish',
        created_by INTEGER,
        created_by_name TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      CREATE TABLE IF NOT EXISTS website_otp_verifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone TEXT NOT NULL,
        otp_code TEXT NOT NULL,
        verified INTEGER DEFAULT 0,
        expires_at TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
    `);

    // Ensure safe column migrations on website_settings
    const websiteCols = [
      { name: "tenant_id", type: "INTEGER DEFAULT 1" },
      { name: "topbar_text", type: "TEXT DEFAULT 'خدمة العملاء والمشاوير 24/7'" },
      { name: "geo_location", type: "TEXT DEFAULT 'المملكة العربية السعودية'" },
      { name: "social_handle", type: "TEXT DEFAULT '@ItqanSoft'" },
      { name: "facebook_url", type: "TEXT DEFAULT ''" },
      { name: "x_url", type: "TEXT DEFAULT ''" },
      { name: "instagram_url", type: "TEXT DEFAULT ''" },
      { name: "show_social_links", type: "INTEGER DEFAULT 1" },
      { name: "show_login_btn", type: "INTEGER DEFAULT 1" },
      { name: "show_register_btn", type: "INTEGER DEFAULT 1" },
      { name: "logo_url", type: "TEXT DEFAULT ''" },
      { name: "system_logo_url", type: "TEXT DEFAULT '/omnisystem-logo.png'" },
      { name: "itqan_logo_url", type: "TEXT DEFAULT ''" },
      { name: "header_logo_type", type: "TEXT DEFAULT 'company'" },
      { name: "footer_logo_type", type: "TEXT DEFAULT 'company'" },
      { name: "favicon_url", type: "TEXT DEFAULT '/omnisystem-logo.png'" },
      { name: "hero_image_url", type: "TEXT DEFAULT ''" },
      { name: "hero_slides_json", type: "TEXT DEFAULT '[]'" },
      { name: "rides_image_url", type: "TEXT DEFAULT ''" },
      { name: "flight_image_url", type: "TEXT DEFAULT ''" },
      { name: "hotel_image_url", type: "TEXT DEFAULT ''" },
      { name: "packages_image_url", type: "TEXT DEFAULT ''" },
      { name: "visas_image_url", type: "TEXT DEFAULT ''" },
      { name: "primary_color", type: "TEXT DEFAULT '#0D6EFD'" },
      { name: "secondary_color", type: "TEXT DEFAULT '#F59E0B'" },
      { name: "button_color", type: "TEXT DEFAULT '#0D6EFD'" },
      { name: "button_hover_color", type: "TEXT DEFAULT '#0B5ED7'" },
      { name: "background_color", type: "TEXT DEFAULT '#F8FAFC'" },
      { name: "card_bg_color", type: "TEXT DEFAULT '#FFFFFF'" },
      { name: "text_primary_color", type: "TEXT DEFAULT '#0F172A'" },
      { name: "text_secondary_color", type: "TEXT DEFAULT '#475569'" },
      { name: "link_color", type: "TEXT DEFAULT '#0D6EFD'" },
      { name: "border_color", type: "TEXT DEFAULT '#E2E8F0'" },
      { name: "navbar_bg_color", type: "TEXT DEFAULT '#FFFFFF'" },
      { name: "footer_bg_color", type: "TEXT DEFAULT '#0F294A'" },
      { name: "design_style", type: "TEXT DEFAULT 'modern'" },
      { name: "theme_mode", type: "TEXT DEFAULT 'light'" },
      { name: "button_radius", type: "TEXT DEFAULT 'rounded'" },
      { name: "card_radius", type: "TEXT DEFAULT 'lg'" },
      { name: "shadow_level", type: "TEXT DEFAULT 'soft'" },
      { name: "font_family", type: "TEXT DEFAULT 'Tajawal'" },
      { name: "base_font_size", type: "INTEGER DEFAULT 16" },
      { name: "content_width", type: "TEXT DEFAULT 'standard'" },
      { name: "section_spacing", type: "TEXT DEFAULT 'normal'" },
      { name: "background_pattern", type: "TEXT DEFAULT 'solid'" },
      { name: "sections_config_json", type: "TEXT DEFAULT ''" },
      { name: "features_json", type: "TEXT DEFAULT ''" },
      { name: "nav_links_json", type: "TEXT DEFAULT ''" },
      { name: "services_showcase_json", type: "TEXT DEFAULT ''" },
      { name: "hero_cta_primary_text", type: "TEXT DEFAULT 'ابدأ البحث عن الرحلات'" },
      { name: "hero_cta_primary_link", type: "TEXT DEFAULT '#services-console'" },
      { name: "hero_cta_secondary_text", type: "TEXT DEFAULT 'استعراض الخدمات'" },
      { name: "hero_cta_secondary_link", type: "TEXT DEFAULT '#services-showcase'" },
      { name: "draft_config_json", type: "TEXT DEFAULT ''" },
      { name: "has_unpublished_changes", type: "INTEGER DEFAULT 0" },
      { name: "published_at", type: "TEXT DEFAULT ''" },
      { name: "custom_domain", type: "TEXT DEFAULT ''" },
      { name: "subdomain", type: "TEXT DEFAULT ''" },
      { name: "inquiry_title", type: "TEXT DEFAULT 'تواصل معنا واحجز رحلتك'" },
      { name: "inquiry_subtitle", type: "TEXT DEFAULT 'فريقنا جاهز لخدمتكم في حجوزات الطيران، المشاوير السياحية وتوصيل المطارات، الفنادق، والتأشيرات على مدار الساعة.'" },
      { name: "footer_desc", type: "TEXT DEFAULT 'منصة متكاملة لحجوزات الطيران والفنادق والتأشيرات وخدمات السفر والسياحة بأحدث التقنيات.'" },
      { name: "footer_unified_id", type: "TEXT DEFAULT ''" },
      { name: "footer_quick_services_title", type: "TEXT DEFAULT 'الخدمات السريعة'" },
      { name: "footer_contact_title", type: "TEXT DEFAULT 'التواصل والمقر'" },
      { name: "footer_address", type: "TEXT DEFAULT 'المملكة العربية السعودية - خدمات النقل والمطارات'" },
      { name: "footer_guarantee_title", type: "TEXT DEFAULT 'ضمانات الجودة والأمان'" },
      { name: "footer_guarantee_desc", type: "TEXT DEFAULT 'جميع الحجوزات مؤكدة برقم مرجعي رسمي معتمد، مع دعم فني متواصل على مدار الساعة.'" },
      { name: "footer_license_badge", type: "TEXT DEFAULT 'حجوزات آمنة ومرخصة 100%'" },
      { name: "footer_copyright", type: "TEXT DEFAULT 'جميع الحقوق محفوظة © 2026 اتقان سوفت — Itqan Soft Travel & Tourism.'" },
      { name: "topbar_announcement", type: "TEXT DEFAULT 'اتقان سوفت للسفر والسياحة • Itqan Soft Travel'" },
      { name: "customer_service_name", type: "TEXT DEFAULT 'خدمة العملاء المعتمدة'" },
      { name: "announcement_badge_1", type: "TEXT DEFAULT 'حجوزات 24/7'" },
      { name: "announcement_badge_2", type: "TEXT DEFAULT 'تأشيرات وطيران'" },
      { name: "nav_subtitle", type: "TEXT DEFAULT 'حلول متكاملة لإدارة وكالات السفر والسياحة'" },
      { name: "hero_title_2", type: "TEXT DEFAULT 'سافر بكل راحة وأمان..'" },
      { name: "hero_title_3", type: "TEXT DEFAULT 'مع اتقان سوفت للسياحة'" },
      { name: "secondary_phone", type: "TEXT DEFAULT ''" },
      { name: "currency", type: "TEXT DEFAULT 'SAR'" },
      { name: "require_id_upload", type: "INTEGER DEFAULT 0" },
      { name: "show_id_upload", type: "INTEGER DEFAULT 1" },
      { name: "team_notification_phone", type: "TEXT DEFAULT ''" },
      { name: "owner_user_id", type: "INTEGER DEFAULT 1" },
      { name: "enable_whatsapp_otp", type: "INTEGER DEFAULT 1" },
      { name: "require_whatsapp_otp", type: "INTEGER DEFAULT 1" },
      { name: "show_website_images", type: "INTEGER DEFAULT 1" },
      { name: "show_hero_image", type: "INTEGER DEFAULT 1" },
      { name: "show_services_images", type: "INTEGER DEFAULT 1" },
      { name: "show_site_logos", type: "INTEGER DEFAULT 1" }
    ];

    for (const col of websiteCols) {
      try {
        db.exec(`ALTER TABLE website_settings ADD COLUMN ${col.name} ${col.type}`);
      } catch {}
    }

    const bookingMigrations = [
      { name: "customer_id", type: "INTEGER" },
      { name: "owner_user_id", type: "INTEGER DEFAULT 1" },
      { name: "esaalat_transaction_id", type: "INTEGER" },
      { name: "esaalat_reference", type: "TEXT" },
      { name: "invoice_id", type: "INTEGER" },
      { name: "journal_entry_id", type: "INTEGER" },
      { name: "approved_by", type: "INTEGER" },
      { name: "approved_by_name", type: "TEXT" },
      { name: "approved_at", type: "TEXT" },
      { name: "rejected_reason", type: "TEXT" },
      { name: "whatsapp_log_id", type: "INTEGER" },
      { name: "whatsapp_scheduled_at", type: "TEXT" },
    ];
    for (const col of bookingMigrations) {
      try {
        db.exec(`ALTER TABLE website_online_bookings ADD COLUMN ${col.name} ${col.type}`);
      } catch {}
    }

    // Ensure neutral default settings row exists when table is empty (never overwrite existing site branding)
    const webSetCount = (db.prepare("SELECT COUNT(*) as c FROM website_settings").get() as { c: number }).c;
    if (webSetCount === 0) {
      db.prepare(`
        INSERT INTO website_settings (
          id, site_name, site_slogan, phone, whatsapp, email, address,
          hero_title, hero_subtitle, flight_enabled, hotel_enabled,
          packages_enabled, visas_enabled, bus_enabled, insurance_enabled,
          flight_markup_val, flight_markup_type, hotel_markup_val, hotel_markup_type,
          package_markup_val, package_markup_type, payment_card_enabled, payment_bank_enabled,
          payment_cash_enabled, bank_name, bank_iban, bank_account_name, promo_code, promo_discount_percent,
          topbar_text, social_handle, facebook_url, x_url, instagram_url,
          inquiry_title, inquiry_subtitle, footer_desc, footer_unified_id,
          footer_quick_services_title, footer_contact_title, footer_address,
          footer_guarantee_title, footer_guarantee_desc, footer_license_badge, footer_copyright
        ) VALUES (
          1, 'OmniFly Pro',
          'بوابة السفر والسياحة المتكاملة',
          '', '', '', '',
          'سافر بكل راحة وأمان..',
          'حجوزات طيران، فنادق، باقات سياحية وتأشيرات سفر بكل سرعة وسهولة.',
          1, 1, 1, 1, 1, 1,
          0, 'percent', 0, 'percent', 0, 'percent',
          1, 1, 1,
          '', '', '', '', 0,
          'OmniFly Pro • بوابة الحجوزات والسياحة', '', '', '', '',
          'تواصل معنا واحجز رحلتك', 'يسعدنا خدمتكم في حجوزات الطيران والفنادق والتأشيرات وخدمات السفر المتكاملة.',
          'منصة متكاملة لإدارة حجوزات السفر والسياحة.',
          '', 'الخدمات السريعة', 'التواصل والمقر', '',
          'ضمانات الجودة والأمان', 'حجوزات مؤكدة ودعم متواصل على مدار الساعة.',
          'حجوزات آمنة ومعتمدة', 'جميع الحقوق محفوظة © OmniFly Pro.'
        )
      `).run();
    }
  } catch (e) {
    console.error("Error creating website tables:", e);
  }

  // Module: Esaalat Electronic Payment Integration (Strictly User-Isolated)
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS esaalat_connections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL UNIQUE,
        account_identifier TEXT DEFAULT '',
        client_id TEXT DEFAULT '',
        client_secret_encrypted TEXT DEFAULT '',
        publishable_key TEXT DEFAULT '',
        webhook_secret_encrypted TEXT DEFAULT '',
        access_token_encrypted TEXT DEFAULT '',
        refresh_token_encrypted TEXT DEFAULT '',
        token_expires_at TEXT,
        auth_mode TEXT DEFAULT 'client_credentials',
        base_url TEXT DEFAULT 'https://api.esaalat.com/api/v1',
        connection_status TEXT DEFAULT 'disconnected',
        last_error TEXT,
        last_tested_at TEXT,
        connected_at TEXT,
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS esaalat_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        esaalat_account_id TEXT NOT NULL,
        account_name TEXT NOT NULL,
        service_name TEXT NOT NULL,
        account_type TEXT DEFAULT 'wallet',
        account_number TEXT DEFAULT '',
        currency TEXT DEFAULT 'YER',
        is_active INTEGER DEFAULT 1,
        is_default INTEGER DEFAULT 0,
        metadata TEXT DEFAULT '{}',
        synced_at TEXT DEFAULT (datetime('now', 'localtime')),
        UNIQUE(user_id, esaalat_account_id)
      );

      CREATE TABLE IF NOT EXISTS esaalat_settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL UNIQUE,
        is_enabled INTEGER DEFAULT 0,
        default_account_id TEXT,
        enabled_account_ids TEXT DEFAULT '[]',
        auto_verification INTEGER DEFAULT 1,
        payment_success_notification INTEGER DEFAULT 1,
        custom_display_name TEXT DEFAULT 'الدفع الإلكتروني عبر إيصالات (Esaalat)',
        supported_currencies TEXT DEFAULT '["YER","SAR"]',
        min_amount REAL DEFAULT 0,
        max_amount REAL DEFAULT 0,
        presentation_mode TEXT DEFAULT 'modal',
        show_testing_wallet INTEGER DEFAULT 0,
        settings_json TEXT DEFAULT '{}',
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS esaalat_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        order_id INTEGER,
        order_type TEXT DEFAULT 'website_booking',
        external_order_id TEXT UNIQUE NOT NULL,
        session_token_hash TEXT,
        intent_id TEXT,
        intent_code TEXT,
        portal_url TEXT,
        transaction_reference TEXT,
        esaalat_account_id TEXT,
        service_name TEXT,
        amount REAL NOT NULL,
        expected_gateway_amount TEXT,
        paid_amount REAL,
        currency TEXT NOT NULL DEFAULT 'YER',
        payment_status TEXT DEFAULT 'pending',
        verification_status TEXT DEFAULT 'unverified',
        verification_source TEXT,
        failure_reason TEXT,
        verified_at TEXT,
        raw_response TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS esaalat_verification_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        transaction_id INTEGER,
        external_order_id TEXT,
        intent_id TEXT,
        event_type TEXT NOT NULL,
        signature_valid INTEGER,
        verification_result TEXT NOT NULL,
        http_status INTEGER,
        message TEXT,
        raw_payload TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE INDEX IF NOT EXISTS idx_esaalat_conn_user ON esaalat_connections(user_id);
      CREATE INDEX IF NOT EXISTS idx_esaalat_acc_user ON esaalat_accounts(user_id, is_active);
      CREATE INDEX IF NOT EXISTS idx_esaalat_set_user ON esaalat_settings(user_id);
      CREATE INDEX IF NOT EXISTS idx_esaalat_tx_user ON esaalat_transactions(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_esaalat_tx_ext ON esaalat_transactions(external_order_id);
      CREATE INDEX IF NOT EXISTS idx_esaalat_tx_order ON esaalat_transactions(order_id, order_type);
      CREATE INDEX IF NOT EXISTS idx_esaalat_vlog_user ON esaalat_verification_logs(user_id, created_at);
    `);
  } catch (e) {
    console.error("Error creating Esaalat tables:", e);
  }

  // Multi-Branch ERP & Isolation Migrations
  try {
    runMultiBranchMigrations(db);
  } catch (e) {
    console.error("Error running multi-branch migrations:", e);
  }
}

function seedData() {
  const userCount = (db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number }).c;
  if (userCount > 0) return;

  const adminHash = hashPassword("admin123");
  const devHash = hashPassword("dev123");

  db.prepare(`INSERT INTO users (username, password_hash, name, role, active) VALUES (?,?,?,?,1)`)
    .run("developer", devHash, "مطور النظام", "developer");
  db.prepare(`INSERT INTO users (username, password_hash, name, role, active) VALUES (?,?,?,?,1)`)
    .run("admin", adminHash, "مدير النظام", "admin");

  const categories = [
    { name: "تذاكر الطيران", color: "#0284c7" },
    { name: "حجوزات الفنادق", color: "#6366f1" },
    { name: "التأشيرات والدخوليات", color: "#10b981" },
    { name: "البرامج والباقات السياحية", color: "#f59e0b" },
    { name: "النقل واللوجستيات", color: "#8b5cf6" },
    { name: "تأمين السفر", color: "#ec4899" }
  ];
  const insertCat = db.prepare("INSERT INTO categories (name, color) VALUES (?,?)");
  const catIds: number[] = [];
  for (const cat of categories) {
    const r = insertCat.run(cat.name, cat.color);
    catIds.push(r.lastInsertRowid as number);
  }

  const defaultSettings: [string, string][] = [
    ["businessName", "OmniFly Pro"],
    ["address", ""],
    ["phone", ""],
    ["taxNumber", ""],
    ["taxRate", "15"],
    ["currency", "ريال"],
    ["receiptMessage", "شكراً لتعاملكم معنا - يسعدنا خدمتكم دائماً"],
    ["printLogo", "true"],
    ["printQr", "false"],
    ["showCashier", "true"],
    ["showCustomer", "true"],
    ["receiptPaperSize", "A4"],
    ["showOrderNumber", "true"],
    ["showTableNumber", "false"],
    ["showDateTime", "true"],
    ["showBarcode", "false"],
    ["showOrderType", "true"],
    ["showTax", "true"],
    ["showDiscount", "true"],
    ["showNotes", "true"],
    ["autoPrintTrigger", "after_payment"],
    ["maxReprintCount", "3"],
    ["masterCopiesCount", "1"],
    ["logoUrl", ""],
  ];
  const insertSetting = db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?,?)");
  for (const [key, value] of defaultSettings) {
    insertSetting.run(key, value);
  }

  // Seed receipt copy configs
  const copyConfigs = [
    { copy_number: 1, label: "نسخة المسافر / العميل" },
    { copy_number: 2, label: "نسخة قسم المبيعات والحجوزات" },
    { copy_number: 3, label: "نسخة الإدارة المالية والمحاسبة" },
    { copy_number: 4, label: "نسخة الأرشيف وسجل الرحلات" },
  ];
  const insertCopy = db.prepare("INSERT OR IGNORE INTO receipt_copy_configs (copy_number, label, enabled) VALUES (?,?,?)");
  for (const c of copyConfigs) {
    insertCopy.run(c.copy_number, c.label, c.copy_number <= 2 ? 1 : 0);
  }

  // Seed department print configs
  const insertDept = db.prepare(
    "INSERT OR IGNORE INTO department_print_configs (category_id, printer_name, copies, enabled, print_order) VALUES (?,?,?,?,?)"
  );
  catIds.forEach((cid, idx) => {
    insertDept.run(cid, null, 1, 1, idx + 1);
  });
}

let accountSyncColumnsReady = false;
function ensureAccountSyncColumns(): void {
  if (accountSyncColumnsReady) return;
  try { db.exec("ALTER TABLE customers ADD COLUMN account_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE suppliers ADD COLUMN account_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_suppliers ADD COLUMN account_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_transport_companies ADD COLUMN account_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_hotels_db ADD COLUMN account_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_partner_offices ADD COLUMN account_code TEXT"); } catch {}
  try { db.exec("ALTER TABLE travel_airlines ADD COLUMN account_code TEXT"); } catch {}
  accountSyncColumnsReady = true;
}

export function syncCustomerAccounts(): void {
  try {
    ensureAccountSyncColumns();

    db.transaction(() => {
      const acc11200 = db.prepare("SELECT id FROM accounts WHERE code = '11200'").get();
      if (!acc11200) {
        db.prepare(`
          INSERT INTO accounts (code, name, type, parent_code, balance, active, is_parent, auto_add, level)
          VALUES ('11200', 'العملاء والذمم المدينة', 'asset', '11000', 0, 1, 1, 1, 2)
        `).run();
      } else {
        db.prepare(`
          UPDATE accounts 
          SET is_parent = 1, type = 'asset', parent_code = '11000' 
          WHERE code = '11200' AND (is_parent != 1 OR type != 'asset' OR parent_code != '11000')
        `).run();
      }

      const allAccounts = db.prepare("SELECT id, code, name, parent_code, is_parent FROM accounts").all() as any[];
      const accByCode = new Map<string, any>();
      const acc112ByName = new Map<string, any>();
      let maxNum112 = 11200;
      for (const a of allAccounts) {
        if (a.code) {
          accByCode.set(String(a.code), a);
          if (String(a.code).startsWith("112") && a.code !== "11200") {
            const num = parseInt(a.code, 10);
            if (!isNaN(num) && num > maxNum112) maxNum112 = num;
          }
        }
        if (a.parent_code === "11200" && a.name) {
          acc112ByName.set(String(a.name).trim(), a);
        }
      }
      const getNextSubCodeCust = () => {
        maxNum112++;
        while (accByCode.has(String(maxNum112))) maxNum112++;
        return String(maxNum112);
      };

      const partnerOffices = db.prepare("SELECT id, name, account_code FROM travel_partner_offices").all() as any[];
      const officeById = new Map<number, any>();
      const officeByName = new Map<string, any>();
      for (const o of partnerOffices) {
        officeById.set(Number(o.id), o);
        if (o.name) officeByName.set(String(o.name), o);
      }

      const stmtInsertAcc = db.prepare(`
        INSERT INTO accounts (code, name, type, parent_code, balance, active, is_parent, auto_add, level)
        VALUES (?, ?, 'asset', '11200', ?, 1, 0, 1, 3)
      `);
      const stmtUpdateOfficeCode = db.prepare("UPDATE travel_partner_offices SET account_code = ? WHERE id = ?");
      const stmtUpdateCustCode = db.prepare("UPDATE customers SET account_code = ? WHERE id = ?");
      const stmtUpdateJournalCode = db.prepare("UPDATE journal_entry_lines SET account_code = ? WHERE account_code = ?");
      const stmtDeleteAccCode = db.prepare("DELETE FROM accounts WHERE code = ?");
      const stmtDeleteAccCust = db.prepare("DELETE FROM account_customers WHERE customer_id = ?");

      const custCols = new Set((db.prepare("PRAGMA table_info(customers)").all() as any[]).map((c: any) => String(c.name)));
      const custSelectCols = [
        "id",
        "name",
        custCols.has("balance") ? "balance" : "0 AS balance",
        custCols.has("account_code") ? "account_code" : "NULL AS account_code",
        custCols.has("affiliation_type") ? "affiliation_type" : "'direct' AS affiliation_type",
        custCols.has("customer_type") ? "customer_type" : "'individual' AS customer_type",
        custCols.has("office_id") ? "office_id" : "NULL AS office_id",
        custCols.has("partner_office_id") ? "partner_office_id" : "NULL AS partner_office_id",
        custCols.has("office_name") ? "office_name" : "NULL AS office_name"
      ].join(", ");
      const customersList = db.prepare(`SELECT ${custSelectCols} FROM customers`).all() as any[];
      for (const cust of customersList) {
        const isIndirect = cust.affiliation_type === 'agency' || 
                           cust.affiliation_type === 'indirect' || 
                           cust.customer_type === 'indirect' || 
                           cust.customer_type === 'agent_customer' || 
                           cust.customer_type === 'sub_customer' || 
                           (cust.office_id != null && Number(cust.office_id) > 0) || 
                           (cust.partner_office_id != null && Number(cust.partner_office_id) > 0) || 
                           (cust.affiliation_type !== 'direct' && cust.office_name && String(cust.office_name).trim() !== '' && !String(cust.office_name).includes('الرئيسي'));

        if (isIndirect) {
          let officeAcc: string | null = null;
          const offId = Number(cust.office_id || cust.partner_office_id || 0);
          if (offId) {
            const off = officeById.get(offId);
            if (off) {
              if (off.account_code && (off.account_code.startsWith("112") || !off.account_code.startsWith("211"))) {
                officeAcc = off.account_code;
              } else {
                const code = getNextSubCodeCust();
                const offName = off.name || `مكتب وسيط #${offId}`;
                stmtInsertAcc.run(code, offName, 0);
                accByCode.set(code, { code, name: offName, parent_code: '11200', is_parent: 0 });
                acc112ByName.set(offName.trim(), { code, name: offName });
                stmtUpdateOfficeCode.run(code, offId);
                off.account_code = code;
                officeAcc = code;
              }
            }
          }
          if (!officeAcc && cust.office_name) {
            const offByName = officeByName.get(String(cust.office_name));
            if (offByName?.account_code) officeAcc = offByName.account_code;
          }
          if (!officeAcc) officeAcc = "11200";

          const oldCode = cust.account_code;
          if (oldCode && oldCode !== officeAcc) {
            try {
              stmtUpdateJournalCode.run(officeAcc, oldCode);
              if (oldCode !== "11200" && oldCode !== "21100" && oldCode !== "21101") {
                stmtDeleteAccCode.run(oldCode);
                accByCode.delete(oldCode);
              }
            } catch {}
          }

          const trimmedCustName = String(cust.name || '').trim();
          const rogue = trimmedCustName ? acc112ByName.get(trimmedCustName) : null;
          if (rogue && !rogue.is_parent && rogue.code && rogue.code !== officeAcc && String(rogue.code).startsWith("112")) {
            try {
              stmtUpdateJournalCode.run(officeAcc, rogue.code);
              if (rogue.code !== "11200" && rogue.code !== "21100" && rogue.code !== "21101") {
                stmtDeleteAccCode.run(rogue.code);
                accByCode.delete(rogue.code);
                acc112ByName.delete(trimmedCustName);
              }
            } catch {}
          }

          try { stmtDeleteAccCust.run(cust.id); } catch {}
          if (cust.account_code !== officeAcc) {
            stmtUpdateCustCode.run(officeAcc, cust.id);
          }
          continue;
        }

        // Direct customers
        let code = cust.account_code;
        let existingAcc = code ? accByCode.get(String(code)) : null;

        if (!existingAcc) {
          const trimmedName = String(cust.name || '').trim();
          const accByName = acc112ByName.get(trimmedName);
          if (accByName) {
            code = accByName.code;
          } else {
            code = getNextSubCodeCust();
            stmtInsertAcc.run(code, cust.name, Number(cust.balance || 0));
            const newObj = { code, name: cust.name, parent_code: '11200', is_parent: 0 };
            accByCode.set(code, newObj);
            if (trimmedName) acc112ByName.set(trimmedName, newObj);
          }
          stmtUpdateCustCode.run(code, cust.id);
        }
      }
    })();
  } catch (err) {
    console.error("Error in syncCustomerAccounts:", err);
  }
}

export function syncSupplierAccounts(): void {
  try {
    ensureAccountSyncColumns();

    db.transaction(() => {
      const acc21100 = db.prepare("SELECT id FROM accounts WHERE code = '21100'").get();
      if (!acc21100) {
        db.prepare(`
          INSERT INTO accounts (code, name, type, parent_code, balance, active, is_parent, auto_add, level)
          VALUES ('21100', 'الذمم الدائنة (شركات الطيران والفنادق والموردين)', 'liability', '21000', 0, 1, 1, 1, 2)
        `).run();
      } else {
        db.prepare(`
          UPDATE accounts 
          SET is_parent = 1, type = 'liability', parent_code = '21000' 
          WHERE code = '21100' AND (is_parent != 1 OR type != 'liability' OR parent_code != '21000')
        `).run();
      }

      const allAccounts = db.prepare("SELECT id, code, name, type, parent_code FROM accounts").all() as any[];
      const accByCode = new Map<string, any>();
      const acc211ByName = new Map<string, any>();
      const acc112ByName = new Map<string, any>();
      let maxNum211 = 21100;
      let maxNum112 = 11200;

      for (const a of allAccounts) {
        if (a.code) {
          accByCode.set(String(a.code), a);
          if (String(a.code).startsWith("211") && a.code !== "21100") {
            const num = parseInt(a.code, 10);
            if (!isNaN(num) && num > maxNum211) maxNum211 = num;
          }
          if (String(a.code).startsWith("112") && a.code !== "11200") {
            const num = parseInt(a.code, 10);
            if (!isNaN(num) && num > maxNum112) maxNum112 = num;
          }
        }
        if (a.parent_code === "21100" && a.name) acc211ByName.set(String(a.name), a);
        if (a.parent_code === "11200" && a.name) acc112ByName.set(String(a.name), a);
      }

      const getNextSubCode = () => {
        maxNum211++;
        while (accByCode.has(String(maxNum211))) maxNum211++;
        return String(maxNum211);
      };
      const getNextSubCode112 = () => {
        maxNum112++;
        while (accByCode.has(String(maxNum112))) maxNum112++;
        return String(maxNum112);
      };

      const stmtInsertAcc = db.prepare(`
        INSERT INTO accounts (code, name, type, parent_code, balance, active, is_parent, auto_add, level)
        VALUES (?, ?, ?, ?, ?, 1, 0, 1, 3)
      `);
      const stmtUpdateAccName = db.prepare("UPDATE accounts SET name = ? WHERE code = ?");

      // Pre-load suppliers lookup maps for airlines sync
      const suppliersList = db.prepare("SELECT id, name, balance, account_code FROM suppliers").all() as any[];
      const supplierByName = new Map<string, any>();
      const supplierByCode = new Map<string, any>();
      for (const s of suppliersList) {
        if (s.name) supplierByName.set(String(s.name), s);
        if (s.account_code) supplierByCode.set(String(s.account_code), s);
      }

      // 0. Travel Airlines
      try {
        const airlinesList = db.prepare("SELECT id, name_ar, agent_name, name_en, iata_code, phone, email, account_code FROM travel_airlines").all() as any[];
        const stmtUpdAir = db.prepare("UPDATE travel_airlines SET account_code = ? WHERE id = ?");
        const stmtInsSupp = db.prepare(`
          INSERT INTO suppliers (name, phone, email, notes, account_code, rating, balance)
          VALUES (?, ?, ?, 'شركة طيران / ناقل جوي - تم الربط التلقائي بدليل الحسابات', ?, 5, 0)
        `);
        const stmtUpdSuppCode = db.prepare("UPDATE suppliers SET account_code = ? WHERE id = ?");

        for (const air of airlinesList) {
          const airName = (air.name_ar || air.agent_name || air.name_en || air.iata_code || "").trim() || (`شركة طيران #${air.id}`);
          let code = air.account_code;
          let existingAcc = code ? accByCode.get(String(code)) : null;

          if (!existingAcc) {
            const accByName = acc211ByName.get(airName);
            if (accByName) {
              code = accByName.code;
            } else {
              code = getNextSubCode();
              stmtInsertAcc.run(code, airName, 'liability', '21100', 0);
              const newAcc = { code, name: airName, type: 'liability', parent_code: '21100' };
              accByCode.set(code, newAcc);
              acc211ByName.set(airName, newAcc);
            }
            stmtUpdAir.run(code, air.id);
          } else if (existingAcc.name !== airName) {
            stmtUpdateAccName.run(airName, code);
            existingAcc.name = airName;
          }

          try {
            const suppMatch = supplierByName.get(airName) || supplierByCode.get(code);
            if (!suppMatch) {
              const info = stmtInsSupp.run(airName, air.phone || null, air.email || null, code);
              const newS = { id: Number(info.lastInsertRowid), name: airName, account_code: code, balance: 0 };
              supplierByName.set(airName, newS);
              supplierByCode.set(code, newS);
            } else if (suppMatch.account_code !== code) {
              stmtUpdSuppCode.run(code, suppMatch.id);
              suppMatch.account_code = code;
            }
          } catch {}
        }
      } catch (e) {
        console.error("Error syncing travel_airlines:", e);
      }

      // 1. Suppliers
      const stmtUpdSupp = db.prepare("UPDATE suppliers SET account_code = ? WHERE id = ?");
      for (const supp of suppliersList) {
        const sName = supp.name || (`مورد #${supp.id}`);
        let code = supp.account_code;
        let existingAcc = code ? accByCode.get(String(code)) : null;

        if (!existingAcc) {
          const accByName = acc211ByName.get(sName);
          if (accByName) {
            code = accByName.code;
          } else {
            code = getNextSubCode();
            stmtInsertAcc.run(code, sName, 'liability', '21100', Number(supp.balance || 0));
            const newAcc = { code, name: sName, type: 'liability', parent_code: '21100' };
            accByCode.set(code, newAcc);
            acc211ByName.set(sName, newAcc);
          }
          stmtUpdSupp.run(code, supp.id);
        } else if (existingAcc.name !== sName) {
          stmtUpdateAccName.run(sName, code);
          existingAcc.name = sName;
        }
      }

      // 2. Travel Suppliers
      const travelSuppliers = db.prepare("SELECT id, name, current_balance, account_code FROM travel_suppliers").all() as any[];
      const stmtUpdTS = db.prepare("UPDATE travel_suppliers SET account_code = ? WHERE id = ?");
      for (const ts of travelSuppliers) {
        const tsName = ts.name || (`مورد سفر #${ts.id}`);
        let code = ts.account_code;
        let existingAcc = code ? accByCode.get(String(code)) : null;

        if (!existingAcc) {
          const accByName = acc211ByName.get(tsName);
          if (accByName) {
            code = accByName.code;
          } else {
            code = getNextSubCode();
            stmtInsertAcc.run(code, tsName, 'liability', '21100', Number(ts.current_balance || 0));
            const newAcc = { code, name: tsName, type: 'liability', parent_code: '21100' };
            accByCode.set(code, newAcc);
            acc211ByName.set(tsName, newAcc);
          }
          stmtUpdTS.run(code, ts.id);
        } else if (existingAcc.name !== tsName) {
          stmtUpdateAccName.run(tsName, code);
          existingAcc.name = tsName;
        }
      }

      // 3. Transport Companies
      try {
        const tcCols = new Set((db.prepare("PRAGMA table_info(travel_transport_companies)").all() as any[]).map((c: any) => String(c.name)));
        const tcSql = `SELECT id, ${tcCols.has("company_name") ? "company_name" : "NULL AS company_name"}, ${tcCols.has("name") ? "name" : "NULL AS name"}, account_code FROM travel_transport_companies`;
        const transportCompanies = db.prepare(tcSql).all() as any[];
        const stmtUpdTC = db.prepare("UPDATE travel_transport_companies SET account_code = ? WHERE id = ?");
        for (const tc of transportCompanies) {
          const tcName = tc.company_name || tc.name || (`شركة نقل بري #${tc.id}`);
          let code = tc.account_code;
          let existingAcc = code ? accByCode.get(String(code)) : null;

          if (!existingAcc) {
            const accByName = acc211ByName.get(tcName);
            if (accByName) {
              code = accByName.code;
            } else {
              code = getNextSubCode();
              stmtInsertAcc.run(code, tcName, 'liability', '21100', 0);
              const newAcc = { code, name: tcName, type: 'liability', parent_code: '21100' };
              accByCode.set(code, newAcc);
              acc211ByName.set(tcName, newAcc);
            }
            stmtUpdTC.run(code, tc.id);
          } else if (existingAcc.name !== tcName) {
            stmtUpdateAccName.run(tcName, code);
            existingAcc.name = tcName;
          }
        }
      } catch (e) {
        console.error("Error syncing travel_transport_companies:", e);
      }

      // 4. Hotels DB
      try {
        const hotelCols = new Set((db.prepare("PRAGMA table_info(travel_hotels_db)").all() as any[]).map((c: any) => String(c.name)));
        const hotelSql = `SELECT id, ${hotelCols.has("name_ar") ? "name_ar" : "NULL AS name_ar"}, ${hotelCols.has("name") ? "name" : "NULL AS name"}, ${hotelCols.has("name_en") ? "name_en" : "NULL AS name_en"}, account_code FROM travel_hotels_db`;
        const hotelsList = db.prepare(hotelSql).all() as any[];
        const stmtUpdHotel = db.prepare("UPDATE travel_hotels_db SET account_code = ? WHERE id = ?");
        for (const h of hotelsList) {
          const hName = (h.name_ar || h.name || h.name_en || "").trim() || (`فندق #${h.id}`);
          let code = h.account_code;
          let existingAcc = code ? accByCode.get(String(code)) : null;

          if (!existingAcc) {
            const accByName = acc211ByName.get(hName);
            if (accByName) {
              code = accByName.code;
            } else {
              code = getNextSubCode();
              stmtInsertAcc.run(code, hName, 'liability', '21100', 0);
              const newAcc = { code, name: hName, type: 'liability', parent_code: '21100' };
              accByCode.set(code, newAcc);
              acc211ByName.set(hName, newAcc);
            }
            stmtUpdHotel.run(code, h.id);
          } else if (existingAcc.name !== hName) {
            stmtUpdateAccName.run(hName, code);
            existingAcc.name = hName;
          }
        }
      } catch (e) {
        console.error("Error syncing travel_hotels_db:", e);
      }

      // 5. Partner Offices (ذمم مدينة - أصول متداولة تحت 11200)
      try {
        const poCols = new Set((db.prepare("PRAGMA table_info(travel_partner_offices)").all() as any[]).map((c: any) => String(c.name)));
        const poSql = `SELECT id, ${poCols.has("name") ? "name" : "NULL AS name"}, ${poCols.has("office_name") ? "office_name" : "NULL AS office_name"}, account_code FROM travel_partner_offices`;
        const partnerOffices = db.prepare(poSql).all() as any[];
        const stmtUpdPO = db.prepare("UPDATE travel_partner_offices SET account_code = ? WHERE id = ?");
        const stmtUpdPOType = db.prepare("UPDATE accounts SET parent_code = '11200', type = 'asset' WHERE code = ?");
        const stmtUpdPOCusts = db.prepare("UPDATE customers SET account_code = ? WHERE office_id = ? AND affiliation_type = 'agency'");

        for (const po of partnerOffices) {
          const poName = po.name || po.office_name || (`مكتب شركاء #${po.id}`);
          let code = po.account_code;

          if (code && (code.startsWith("211") || code === "21100")) {
            const oldCode = code;
            const newCode = getNextSubCode112();
            try {
              stmtInsertAcc.run(newCode, poName, 'asset', '11200', 0);
              accByCode.set(newCode, { code: newCode, name: poName, type: 'asset', parent_code: '11200' });
              acc112ByName.set(poName, { code: newCode, name: poName });
              db.prepare("UPDATE journal_entry_lines SET account_code = ? WHERE account_code = ?").run(newCode, oldCode);
              try {
                db.prepare("DELETE FROM accounts WHERE code = ?").run(oldCode);
                accByCode.delete(oldCode);
              } catch {
                try { db.prepare("UPDATE accounts SET active = 0 WHERE code = ?").run(oldCode); } catch {}
              }
            } catch (mErr) {
              console.error("Migration of partner office account error:", mErr);
            }
            stmtUpdPO.run(newCode, po.id);
            stmtUpdPOCusts.run(newCode, po.id);
            code = newCode;
          }

          let existingAcc = code ? accByCode.get(String(code)) : null;

          if (!existingAcc) {
            const accByName = acc112ByName.get(poName);
            if (accByName) {
              code = accByName.code;
            } else {
              code = getNextSubCode112();
              stmtInsertAcc.run(code, poName, 'asset', '11200', 0);
              const newAcc = { code, name: poName, type: 'asset', parent_code: '11200' };
              accByCode.set(code, newAcc);
              acc112ByName.set(poName, newAcc);
            }
            stmtUpdPO.run(code, po.id);
          } else {
            if (existingAcc.name !== poName) {
              stmtUpdateAccName.run(poName, code);
              existingAcc.name = poName;
            }
            if (existingAcc.parent_code !== '11200' || existingAcc.type !== 'asset') {
              stmtUpdPOType.run(code);
              existingAcc.parent_code = '11200';
              existingAcc.type = 'asset';
            }
          }
        }
      } catch (e) {
        console.error("Error syncing travel_partner_offices:", e);
      }
    })();

    syncCustomerAccounts();
  } catch (err) {
    console.error("Error in syncSupplierAccounts:", err);
  }
}

export function ensureDefaultAccountingChart(): void {
  try {
    const requiredAccounts = [
      { code: '11100', name: 'الصندوق الرئيسي لوكالة السفر', type: 'asset', parent_code: '11000' },
      { code: '11120', name: 'البنوك والمصارف بالحسابات الجارية', type: 'asset', parent_code: '11000' },
      { code: '11200', name: 'الذمم المدينة (عملاء وشركات السياحة)', type: 'asset', parent_code: '11000', is_parent: 1 },
      { code: '21100', name: 'الذمم الدائنة (شركات الطيران والفنادق والموردين)', type: 'liability', parent_code: '21000', is_parent: 1 },
      { code: '41001', name: 'إيرادات وعمولات مبيعات تذاكر الطيران', type: 'revenue', parent_code: '41000' },
      { code: '42001', name: 'إيرادات وعمولات مبيعات حجوزات الفنادق', type: 'revenue', parent_code: '42000' },
      { code: '43001', name: 'إيرادات وعمولات مبيعات معاملات التأشيرات', type: 'revenue', parent_code: '43000' },
      { code: '44001', name: 'إيرادات وعمولات مبيعات وتذاكر النقل البري والباصات', type: 'revenue', parent_code: '44000' },
      { code: '45000', name: 'إيرادات العمولات والحوافز والخدمات المباشرة', type: 'revenue', parent_code: '40000' },
      { code: '41020', name: 'مردودات مبيعات خدمات السفر والتذاكر', type: 'revenue', parent_code: '41000' },
      { code: '51000', name: 'تكلفة تذاكر الطيران المباشرة', type: 'cogs', parent_code: '50000' },
      { code: '52000', name: 'تكلفة حجوزات الفنادق المباشرة', type: 'cogs', parent_code: '50000' },
      { code: '53000', name: 'تكلفة رسوم السفارات والتأشيرات', type: 'cogs', parent_code: '50000' },
      { code: '54000', name: 'تكلفة وتذاكر النقل البري والباصات المباشرة', type: 'cogs', parent_code: '50000' },
      { code: '55000', name: 'تكلفة وثائق التأمين والمصروفات التشغيلية المباشرة', type: 'cogs', parent_code: '50000' },
    ];

    for (const acc of requiredAccounts) {
      const exists = db.prepare("SELECT id FROM accounts WHERE code = ?").get(acc.code);
      if (!exists) {
        db.prepare(`
          INSERT INTO accounts (code, name, type, parent_code, balance, active, is_parent, auto_add, level)
          VALUES (?, ?, ?, ?, 0, 1, ?, 1, 3)
        `).run(acc.code, acc.name, acc.type, acc.parent_code, acc.is_parent ? 1 : 0);
      }
    }
  } catch (err) {
    console.error("Error in ensureDefaultAccountingChart:", err);
  }
}

export function ensureUmrahPilgrimsData(): void {
  // Intentionally no-op: never inject fake pilgrims or dummy customers
}

export function ensureTravelHotelsColumns() {
  try {
    const cols = (db.prepare("PRAGMA table_info(travel_hotels)").all() as any[]).map(c => c.name);
    const set = new Set(cols);
    const required: [string, string][] = [
      ["booking_ref", "TEXT"],
      ["voucher_number", "TEXT"],
      ["confirmation_number", "TEXT"],
      ["customer_id", "INTEGER"],
      ["customer_name", "TEXT"],
      ["passenger_id", "INTEGER"],
      ["guest_name", "TEXT"],
      ["guest_phone", "TEXT"],
      ["guest_passport", "TEXT"],
      ["hotel_db_id", "INTEGER"],
      ["hotel_name", "TEXT"],
      ["country", "TEXT"],
      ["city", "TEXT"],
      ["city_country", "TEXT"],
      ["check_in", "TEXT"],
      ["check_out", "TEXT"],
      ["room_type", "TEXT DEFAULT 'مزدوجة'"],
      ["nights", "INTEGER DEFAULT 1"],
      ["customer_days", "INTEGER DEFAULT 1"],
      ["supplier_days", "INTEGER DEFAULT 1"],
      ["rooms_count", "INTEGER DEFAULT 1"],
      ["guests_count", "INTEGER DEFAULT 1"],
      ["meal_plan", "TEXT DEFAULT 'إفطار شامل (Bed & Breakfast)'"],
      ["cost_price", "REAL DEFAULT 0"],
      ["selling_price", "REAL DEFAULT 0"],
      ["commission", "REAL DEFAULT 0"],
      ["profit", "REAL DEFAULT 0"],
      ["customer_currency", "TEXT DEFAULT 'SAR'"],
      ["supplier_currency", "TEXT DEFAULT 'SAR'"],
      ["commission_currency", "TEXT DEFAULT 'SAR'"],
      ["customer_statement", "TEXT"],
      ["supplier_statement", "TEXT"],
      ["commission_statement", "TEXT"],
      ["payment_method", "TEXT DEFAULT 'cash'"],
      ["payment_status", "TEXT DEFAULT 'paid'"],
      ["paid_amount", "REAL DEFAULT 0"],
      ["remaining_balance", "REAL DEFAULT 0"],
      ["supplier_payment_method", "TEXT DEFAULT 'credit'"],
      ["supplier_payment_status", "TEXT DEFAULT 'unpaid'"],
      ["supplier_paid_amount", "REAL DEFAULT 0"],
      ["supplier_remaining_balance", "REAL DEFAULT 0"],
      ["supplier_office_id", "INTEGER"],
      ["supplier_office_name", "TEXT"],
      ["supplier_id", "INTEGER"],
      ["supplier_name", "TEXT"],
      ["status", "TEXT DEFAULT 'confirmed'"],
      ["issue_date", "TEXT"],
      ["notes", "TEXT"],
      ["branch_id", "INTEGER DEFAULT 1"]
    ];
    for (const [col, colType] of required) {
      if (!set.has(col)) {
        try { db.exec(`ALTER TABLE travel_hotels ADD COLUMN ${col} ${colType}`); } catch {}
      }
    }
  } catch (e) {
    console.error("ensureTravelHotelsColumns warning:", e);
  }
}

export function ensureTravelBusBookingsColumns() {
  try {
    const cols = (db.prepare("PRAGMA table_info(travel_bus_bookings)").all() as any[]).map(c => c.name);
    const set = new Set(cols);
    const required: [string, string][] = [
      ["booking_number", "TEXT"],
      ["ticket_number", "TEXT"],
      ["pnr_number", "TEXT"],
      ["trip_type", "TEXT DEFAULT 'one_way'"],
      ["bus_type", "TEXT"],
      ["bus_number", "TEXT"],
      ["seat_number", "TEXT"],
      ["customer_id", "INTEGER"],
      ["customer_name", "TEXT"],
      ["passenger_id", "INTEGER"],
      ["passenger_name", "TEXT"],
      ["passenger_phone", "TEXT"],
      ["passenger_national_id", "TEXT"],
      ["selling_price", "REAL DEFAULT 0"],
      ["customer_currency", "TEXT DEFAULT 'SAR'"],
      ["customer_statement", "TEXT"],
      ["company_id", "INTEGER"],
      ["company_name", "TEXT"],
      ["cost_price", "REAL DEFAULT 0"],
      ["supplier_currency", "TEXT DEFAULT 'SAR'"],
      ["supplier_statement", "TEXT"],
      ["agency_commission", "REAL DEFAULT 0"],
      ["commission_currency", "TEXT DEFAULT 'SAR'"],
      ["commission_statement", "TEXT"],
      ["exchange_rate", "REAL DEFAULT 1"],
      ["origin_city", "TEXT"],
      ["origin_station", "TEXT"],
      ["destination_city", "TEXT"],
      ["destination_station", "TEXT"],
      ["departure_date", "TEXT"],
      ["departure_time", "TEXT"],
      ["boarding_time", "TEXT"],
      ["arrival_date", "TEXT"],
      ["arrival_time", "TEXT"],
      ["return_departure_date", "TEXT"],
      ["luggage_weight", "REAL DEFAULT 30"],
      ["luggage_pieces", "INTEGER DEFAULT 2"],
      ["payment_method", "TEXT DEFAULT 'cash'"],
      ["payment_status", "TEXT DEFAULT 'paid'"],
      ["paid_amount", "REAL DEFAULT 0"],
      ["remaining_balance", "REAL DEFAULT 0"],
      ["supplier_payment_method", "TEXT DEFAULT 'credit'"],
      ["supplier_payment_status", "TEXT DEFAULT 'unpaid'"],
      ["supplier_paid_amount", "REAL DEFAULT 0"],
      ["supplier_remaining_balance", "REAL DEFAULT 0"],
      ["status", "TEXT DEFAULT 'confirmed'"],
      ["issue_date", "TEXT"],
      ["issued_by", "TEXT"],
      ["notes", "TEXT"]
    ];
    for (const [col, colType] of required) {
      if (!set.has(col)) {
        try { db.exec(`ALTER TABLE travel_bus_bookings ADD COLUMN ${col} ${colType}`); } catch {}
      }
    }
  } catch (e) {
    console.error("ensureTravelBusBookingsColumns warning:", e);
  }
}

export function ensureTravelVisasColumns() {
  try {
    const cols = (db.prepare("PRAGMA table_info(travel_visas)").all() as any[]).map(c => c.name);
    const set = new Set(cols);
    const required: [string, string][] = [
      ["visa_number", "TEXT"],
      ["application_number", "TEXT"],
      ["customer_id", "INTEGER"],
      ["passenger_id", "INTEGER"],
      ["country", "TEXT"],
      ["visa_type", "TEXT"],
      ["status", "TEXT DEFAULT 'under_process'"],
      ["application_date", "TEXT"],
      ["expected_travel_date", "TEXT"],
      ["expiry_date", "TEXT"],
      ["duration_days", "INTEGER DEFAULT 30"],
      ["cost_price", "REAL DEFAULT 0"],
      ["selling_price", "REAL DEFAULT 0"],
      ["office_fees", "REAL DEFAULT 0"],
      ["paid_amount", "REAL DEFAULT 0"],
      ["remaining_balance", "REAL DEFAULT 0"],
      ["responsible_employee", "TEXT"],
      ["embassy_entity", "TEXT"],
      ["supplier_agent", "TEXT"],
      ["supplier_office_id", "INTEGER"],
      ["supplier_office_name", "TEXT"],
      ["customer_currency", "TEXT DEFAULT 'SAR'"],
      ["customer_statement", "TEXT"],
      ["supplier_currency", "TEXT DEFAULT 'SAR'"],
      ["supplier_statement", "TEXT"],
      ["agency_commission", "REAL DEFAULT 0"],
      ["commission_currency", "TEXT DEFAULT 'SAR'"],
      ["exchange_rate", "REAL DEFAULT 1"],
      ["payment_method", "TEXT DEFAULT 'cash'"],
      ["payment_status", "TEXT DEFAULT 'paid'"],
      ["supplier_payment_method", "TEXT DEFAULT 'credit'"],
      ["supplier_payment_status", "TEXT DEFAULT 'unpaid'"],
      ["supplier_paid_amount", "REAL DEFAULT 0"],
      ["supplier_remaining_balance", "REAL DEFAULT 0"],
      ["issued_visa_number", "TEXT"],
      ["issue_date", "TEXT"],
      ["rejection_reason", "TEXT"],
      ["rejection_date", "TEXT"],
      ["delivered_to", "TEXT"],
      ["delivery_date", "TEXT"],
      ["delivery_method", "TEXT"],
      ["delivery_notes", "TEXT"],
      ["border_number", "TEXT"],
      ["service_voucher_no", "TEXT"],
      ["checklist_passport", "INTEGER DEFAULT 0"],
      ["checklist_photos", "INTEGER DEFAULT 0"],
      ["checklist_hotel", "INTEGER DEFAULT 0"],
      ["checklist_ticket", "INTEGER DEFAULT 0"],
      ["checklist_bank", "INTEGER DEFAULT 0"],
      ["checklist_job_letter", "INTEGER DEFAULT 0"],
      ["checklist_insurance", "INTEGER DEFAULT 0"],
      ["checklist_extra", "INTEGER DEFAULT 0"],
      ["missing_docs", "TEXT"],
      ["notes", "TEXT"],
      ["embassy_id", "INTEGER"],
      ["embassy_fees", "REAL DEFAULT 0"],
      ["extra_services_fees", "REAL DEFAULT 0"],
      ["other_expenses", "REAL DEFAULT 0"],
      ["discount_amount", "REAL DEFAULT 0"],
      ["tax_amount", "REAL DEFAULT 0"],
      ["is_free", "INTEGER DEFAULT 0"],
      ["reversal_entry_id", "INTEGER"],
      ["is_reversed", "INTEGER DEFAULT 0"],
      ["supplier_source_type", "TEXT"],
      ["supplier_ref_id", "INTEGER"],
      ["supplier_account_code", "TEXT"],
      ["branch_id", "INTEGER DEFAULT 1"]
    ];
    for (const [col, colType] of required) {
      if (!set.has(col)) {
        try { db.exec(`ALTER TABLE travel_visas ADD COLUMN ${col} ${colType}`); } catch {}
      }
    }
  } catch (e) {
    console.error("ensureTravelVisasColumns warning:", e);
  }
}

export function ensureTravelEmbassiesTable() {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS travel_embassies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        country TEXT NOT NULL,
        city TEXT,
        embassy_type TEXT DEFAULT 'embassy',
        phone TEXT,
        whatsapp_number TEXT,
        email TEXT,
        website_url TEXT,
        portal_url TEXT,
        address TEXT,
        contact_person TEXT,
        working_hours TEXT,
        required_documents TEXT,
        visa_fees REAL DEFAULT 0,
        processing_days INTEGER DEFAULT 7,
        account_code TEXT,
        active INTEGER DEFAULT 1,
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      )
    `);

    try { db.exec("ALTER TABLE travel_embassies ADD COLUMN account_code TEXT"); } catch {}

    // Ensure extra columns on partner offices as well
    try { db.exec("ALTER TABLE travel_partner_offices ADD COLUMN whatsapp_number TEXT"); } catch {}
    try { db.exec("ALTER TABLE travel_partner_offices ADD COLUMN license_number TEXT"); } catch {}
    try { db.exec("ALTER TABLE travel_partner_offices ADD COLUMN license_expiry TEXT"); } catch {}
    try { db.exec("ALTER TABLE travel_partner_offices ADD COLUMN covered_countries TEXT"); } catch {}
    try { db.exec("ALTER TABLE travel_partner_offices ADD COLUMN accepted_currencies TEXT DEFAULT 'SAR,USD,YER'"); } catch {}

    const count = (db.prepare("SELECT COUNT(*) as c FROM travel_embassies").get() as any)?.c || 0;
    if (count === 0) {
      const stmt = db.prepare(`
        INSERT INTO travel_embassies (name, country, city, embassy_type, phone, whatsapp_number, email, website_url, portal_url, address, contact_person, working_hours, required_documents, visa_fees, processing_days, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run(
        "القنصلية العامة للمملكة العربية السعودية", "المملكة العربية السعودية", "جدة / الرياض / صنعاء", "consulate",
        "+966114882200", "+966550011223", "visa@mofa.gov.sa", "https://visa.mofa.gov.sa", "https://enjazit.com.sa",
        "الحي الدبلوماسي - الرياض", "قسم شؤون التأشيرات والقنصليات", "الأحد - الخميس: 8:00 ص - 3:00 م",
        "جواز سفر ساري لأكثر من 6 أشهر، صورتان شخصيتان، كشف حساب بنكي، تأمين طبي معتمد", 300, 3, "الجهة الرسمية لاعتماد تأشيرات العمرة، الزيارة، والعمل"
      );
      stmt.run(
        "سفارة جمهورية مصر العربية", "جمهورية مصر العربية", "الرياض / صنعاء / القاهرة", "embassy",
        "+20227940000", "+201001122334", "consular@mfa.gov.eg", "https://mfa.gov.eg", "https://visa2egypt.gov.eg",
        "شارع النيل - القاهرة", "إدارة التأشيرات القنصلية", "الأحد - الخميس: 9:00 ص - 2:00 م",
        "جواز السفر الأصلي، إثبات حجز طيران وفندق، موافقة أمنية عند اللزوم، صورتان شخصيتان", 150, 5, "تأشيرات سياحية وزيارة عمل وتأشيرات الدخول المتعدد"
      );
      stmt.run(
        "سفارة سلطنة عمان", "سلطنة عمان", "مسقط / الرياض", "embassy",
        "+96824601111", "+96899112233", "info@rop.gov.om", "https://evisa.rop.gov.om", "https://evisa.rop.gov.om",
        "شاطئ القرم - مسقط", "قسم التأشيرة الإلكترونية الموحدة", "الأحد - الخميس: 8:00 ص - 2:00 م",
        "جواز سفر ساري، صورة شخصية رقمية، تذكرة عودة مؤكدة، حجز فندقي", 200, 2, "إصدار فوري إلكتروني للتأشيرات السياحية والتجارية"
      );
      stmt.run(
        "سفارة الإمارات العربية المتحدة", "الإمارات العربية المتحدة", "أبوظبي / دبي", "embassy",
        "+97124444444", "+971501122334", "gdrfad@dnrd.ae", "https://smartservices.icp.gov.ae", "https://smartservices.icp.gov.ae",
        "شارع السفارات - أبوظبي", "إدارة شؤون الإقامة والجنسية", "الإثنين - الجمعة: 8:00 ص - 3:00 م",
        "صورة جواز السفر واضحة، صورة ملونة، تأمين سفر صحي", 350, 2, "تأشيرات سياحة 30/60 يوم وتأشيرات ترانزيت وإقامة عمل"
      );
      stmt.run(
        "سفارة الجمهورية التركية", "تركيا", "أنقرة / إسطنبول", "embassy",
        "+903124555555", "+905321122334", "consular@mfa.gov.tr", "https://www.evisa.gov.tr", "https://www.evisa.gov.tr",
        "أنقرة - تشاداش", "قسم التأشيرات والتصاديق", "الإثنين - الجمعة: 9:00 ص - 1:00 م",
        "جواز سفر صالح، تأشيرة شنغن أو أمريكية سارية (للتأشيرة الإلكترونية)، حجز فندقي وتذكرة", 250, 4, "بوابة التأشيرة الإلكترونية الرسمية ومراكز التقديم المعتمدة"
      );
      stmt.run(
        "سفارة المملكة الأردنية الهاشمية", "الأردن", "عمان", "embassy",
        "+96265900000", "+962791122334", "info@moi.gov.jo", "https://eservices.moi.gov.jo", "https://eservices.moi.gov.jo",
        "عمان - الدوار الرابع", "قسم التأشيرات القنصلية", "الأحد - الخميس: 8:30 ص - 2:30 م",
        "جواز سفر لا تقل صلاحيته عن 6 أشهر، نموذج الطلب، تذكرة ذهاب وعودة", 180, 4, "تأشيرات علاجية وسياحية ودراسية"
      );
      stmt.run(
        "سفارة ماليزيا", "ماليزيا", "كوالالمبور", "embassy",
        "+60380008000", "+60123456789", "visa@imi.gov.my", "https://malaysiavisa.imi.gov.my", "https://malaysiavisa.imi.gov.my",
        "كوالالمبور - جالان سلطان", "إدارة الهجرة الماليزية eVisa", "الإثنين - الجمعة: 8:00 ص - 4:00 م",
        "جواز سفر، حجز طيران مؤكد، حجز فندقي، صور شخصية بيضاء", 120, 3, "eVisa السياحية والدراسية وخدمات تصريح الدخول الرقمي MDAC"
      );
    }
  } catch (e) {
    console.warn("ensureTravelEmbassiesTable warning:", e);
  }
}

export function fixTravelForeignKeys() {
  const copyCommonColumns = (fromTable: string, toTable: string) => {
    const oldCols = new Set(
      (db.prepare(`PRAGMA table_info("${fromTable}")`).all() as any[]).map((c) => String(c.name))
    );
    const newCols = (db.prepare(`PRAGMA table_info("${toTable}")`).all() as any[]).map((c) =>
      String(c.name)
    );
    const common = newCols.filter((c) => oldCols.has(c));
    if (common.length === 0) return;
    const colList = common.map((c) => `"${c}"`).join(", ");
    db.exec(`INSERT INTO "${toTable}" (${colList}) SELECT ${colList} FROM "${fromTable}"`);
  };

  try {
    // Ensure latest columns exist before inspecting/migrating schemas
    ensureTravelVisasColumns();
    ensureTravelHotelsColumns();

    // 1. Check travel_visas foreign keys
    const visasFks = db.prepare("PRAGMA foreign_key_list(travel_visas)").all() as any[];
    const hasVisaSuppFk = visasFks.some(fk => fk.table === 'travel_partner_offices' && fk.from === 'supplier_office_id');

    if (hasVisaSuppFk) {
      console.log("Migrating travel_visas schema to remove supplier_office_id foreign key constraint...");
      db.transaction(() => {
        db.pragma("foreign_keys = OFF");
        
        // Backup
        db.exec("ALTER TABLE travel_visas RENAME TO travel_visas_old");
        
        // Create new table
        db.exec(`
          CREATE TABLE travel_visas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            visa_number TEXT UNIQUE,
            customer_id INTEGER REFERENCES customers(id),
            passenger_id INTEGER REFERENCES travel_passengers(id),
            country TEXT NOT NULL,
            visa_type TEXT DEFAULT 'سياحية',
            status TEXT DEFAULT 'under_process',
            application_date TEXT,
            expiry_date TEXT,
            cost_price REAL DEFAULT 0,
            selling_price REAL DEFAULT 0,
            missing_docs TEXT,
            notes TEXT,
            created_at TEXT DEFAULT (datetime('now', 'localtime')),
            application_number TEXT,
            expected_travel_date TEXT,
            duration_days INTEGER DEFAULT 30,
            office_fees REAL DEFAULT 0,
            paid_amount REAL DEFAULT 0,
            remaining_balance REAL DEFAULT 0,
            responsible_employee TEXT,
            embassy_entity TEXT,
            supplier_agent TEXT,
            checklist_passport INTEGER DEFAULT 0,
            checklist_photos INTEGER DEFAULT 0,
            checklist_hotel INTEGER DEFAULT 0,
            checklist_ticket INTEGER DEFAULT 0,
            checklist_bank INTEGER DEFAULT 0,
            checklist_job_letter INTEGER DEFAULT 0,
            checklist_insurance INTEGER DEFAULT 0,
            checklist_extra INTEGER DEFAULT 0,
            issued_visa_number TEXT,
            issue_date TEXT,
            rejection_reason TEXT,
            rejection_date TEXT,
            delivered_to TEXT,
            delivery_date TEXT,
            delivery_method TEXT,
            delivery_notes TEXT,
            border_number TEXT,
            service_voucher_no TEXT,
            supplier_office_id INTEGER,
            supplier_office_name TEXT,
            customer_currency TEXT DEFAULT 'SAR',
            customer_statement TEXT,
            supplier_currency TEXT DEFAULT 'SAR',
            supplier_statement TEXT,
            agency_commission REAL DEFAULT 0,
            commission_currency TEXT DEFAULT 'SAR',
            exchange_rate REAL DEFAULT 1,
            account_entry_id INTEGER,
            outward_date TEXT,
            batch_number TEXT,
            outward_voucher_no TEXT,
            inward_date TEXT,
            inward_note TEXT,
            inward_status TEXT,
            department TEXT DEFAULT 'عام',
            delivery_type TEXT DEFAULT 'باليد',
            payment_method TEXT DEFAULT 'cash',
            payment_status TEXT DEFAULT 'paid',
            invoice_number TEXT,
            tax_amount REAL DEFAULT 0,
            supplier_payment_method TEXT DEFAULT 'credit',
            supplier_payment_status TEXT DEFAULT 'unpaid',
            supplier_paid_amount REAL DEFAULT 0,
            supplier_remaining_balance REAL DEFAULT 0,
            embassy_id INTEGER,
            embassy_fees REAL DEFAULT 0,
            extra_services_fees REAL DEFAULT 0,
            other_expenses REAL DEFAULT 0,
            discount_amount REAL DEFAULT 0,
            is_free INTEGER DEFAULT 0,
            reversal_entry_id INTEGER,
            is_reversed INTEGER DEFAULT 0,
            branch_id INTEGER DEFAULT 1
          )
        `);

        // Copy common columns dynamically so missing legacy columns never fail migration
        copyCommonColumns("travel_visas_old", "travel_visas");

        // Drop backup
        db.exec("DROP TABLE travel_visas_old");
        db.pragma("foreign_keys = ON");
      })();
      ensureTravelVisasColumns();
      console.log("travel_visas schema migrated successfully.");
    }

    // 2. Check travel_hotels foreign keys
    const hotelsFks = db.prepare("PRAGMA foreign_key_list(travel_hotels)").all() as any[];
    const hasHotelSuppFk = hotelsFks.some(fk => fk.table === 'travel_partner_offices' && fk.from === 'supplier_office_id');

    if (hasHotelSuppFk) {
      console.log("Migrating travel_hotels schema to remove supplier_office_id foreign key constraint...");
      db.transaction(() => {
        db.pragma("foreign_keys = OFF");
        
        // Backup
        db.exec("ALTER TABLE travel_hotels RENAME TO travel_hotels_old");
        
        // Create new table
        db.exec(`
          CREATE TABLE travel_hotels (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            booking_ref TEXT UNIQUE,
            customer_id INTEGER REFERENCES customers(id),
            passenger_id INTEGER REFERENCES travel_passengers(id),
            hotel_name TEXT NOT NULL,
            city_country TEXT NOT NULL,
            check_in TEXT,
            check_out TEXT,
            room_type TEXT DEFAULT 'مزدوجة',
            nights INTEGER DEFAULT 1,
            cost_price REAL DEFAULT 0,
            selling_price REAL DEFAULT 0,
            status TEXT DEFAULT 'confirmed',
            notes TEXT,
            created_at TEXT DEFAULT (datetime('now', 'localtime')),
            voucher_number TEXT,
            hotel_db_id INTEGER REFERENCES travel_hotels_db(id),
            country TEXT,
            city TEXT,
            customer_days INTEGER DEFAULT 1,
            supplier_days INTEGER DEFAULT 1,
            customer_currency TEXT DEFAULT 'SAR',
            supplier_currency TEXT DEFAULT 'SAR',
            commission_currency TEXT DEFAULT 'SAR',
            customer_statement TEXT,
            supplier_statement TEXT,
            commission_statement TEXT,
            commission REAL DEFAULT 0,
            profit REAL DEFAULT 0,
            rooms_count INTEGER DEFAULT 1,
            guests_count INTEGER DEFAULT 1,
            meal_plan TEXT DEFAULT 'إفطار شامل (Bed & Breakfast)',
            payment_method TEXT DEFAULT 'cash',
            payment_status TEXT DEFAULT 'paid',
            paid_amount REAL DEFAULT 0,
            remaining_balance REAL DEFAULT 0,
            supplier_payment_method TEXT DEFAULT 'credit',
            supplier_payment_status TEXT DEFAULT 'unpaid',
            supplier_paid_amount REAL DEFAULT 0,
            supplier_remaining_balance REAL DEFAULT 0,
            guest_name TEXT,
            guest_phone TEXT,
            guest_passport TEXT,
            confirmation_number TEXT,
            issue_date TEXT,
            customer_name TEXT,
            supplier_office_id INTEGER,
            supplier_office_name TEXT,
            supplier_id INTEGER,
            supplier_name TEXT,
            branch_id INTEGER DEFAULT 1
          )
        `);

        // Copy common columns dynamically so missing legacy columns never fail migration
        copyCommonColumns("travel_hotels_old", "travel_hotels");

        // Drop backup
        db.exec("DROP TABLE travel_hotels_old");
        db.pragma("foreign_keys = ON");
      })();
      ensureTravelHotelsColumns();
      console.log("travel_hotels schema migrated successfully.");
    }

    // 3. Check travel_documents foreign keys
    const docsFks = db.prepare("PRAGMA foreign_key_list(travel_documents)").all() as any[];
    const hasOldVisaFk = docsFks.some(fk => fk.table === 'travel_visas_old');
    if (hasOldVisaFk) {
      console.log("Migrating travel_documents schema to fix foreign keys...");
      db.transaction(() => {
        db.pragma("foreign_keys = OFF");
        db.exec("ALTER TABLE travel_documents RENAME TO travel_documents_old");
        db.exec(`
          CREATE TABLE travel_documents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            document_type TEXT NOT NULL DEFAULT 'جواز السفر',
            title TEXT NOT NULL,
            file_url TEXT,
            file_name TEXT,
            file_size INTEGER DEFAULT 0,
            customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
            passenger_id INTEGER REFERENCES travel_passengers(id) ON DELETE SET NULL,
            booking_id INTEGER REFERENCES travel_bookings(id) ON DELETE SET NULL,
            visa_id INTEGER REFERENCES travel_visas(id) ON DELETE SET NULL,
            expiry_date TEXT,
            notify_before_days INTEGER DEFAULT 30,
            notes TEXT,
            created_at TEXT DEFAULT (datetime('now', 'localtime')),
            branch_id INTEGER DEFAULT 1
          )
        `);
        copyCommonColumns("travel_documents_old", "travel_documents");
        db.exec("DROP TABLE travel_documents_old");
        db.pragma("foreign_keys = ON");
      })();
      console.log("travel_documents schema migrated successfully.");
    }
  } catch (err: any) {
    console.error("Error migrating travel schemas:", err);
  }
}

const skipDemoSeedOnStartup = process.env.OMNIFLY_MODE === "local" || process.env.OMNIFLY_NO_SEED === "1";

function runDatabaseStartupInitialization() {
  initSchema();
  runMigrations();
  if (!skipDemoSeedOnStartup) {
    seedData();
  }
  ensureDefaultAccountingChart();
  syncSupplierAccounts();
  fixTravelForeignKeys();
  ensureTravelHotelsColumns();
  ensureTravelBusBookingsColumns();
  ensureTravelVisasColumns();
  ensureTravelEmbassiesTable();
  ensureLanTablesInitialized();
  runMultiBranchMigrations(masterDb);
  initHybridCoreTables(masterDb, getDbDir(), 1);
  ensureSyncMetadataAndTriggers(masterDb, 1, true);
  reconcileTenantRegistryFromDisk();
  registerDbSnapshotSource("master", dbPath, (dest) => dbInstance.backupToFile(dest));
  try {
    masterDb.exec(`
      UPDATE journal_entry_lines
      SET account_code = (SELECT code FROM accounts WHERE id = journal_entry_lines.account_id)
      WHERE account_code IS NULL AND account_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_jel_entry_id ON journal_entry_lines(journal_entry_id);
      CREATE INDEX IF NOT EXISTS idx_jel_account_id ON journal_entry_lines(account_id);
      CREATE INDEX IF NOT EXISTS idx_jel_account_code ON journal_entry_lines(account_code);
      CREATE INDEX IF NOT EXISTS idx_je_entry_date ON journal_entries(entry_date, id);
      CREATE INDEX IF NOT EXISTS idx_je_source ON journal_entries(source_type, source_id);
      CREATE INDEX IF NOT EXISTS idx_je_doc_type ON journal_entries(doc_type);
      CREATE INDEX IF NOT EXISTS idx_acc_parent_code ON accounts(parent_code);
      CREATE INDEX IF NOT EXISTS idx_acc_type ON accounts(type);
      CREATE INDEX IF NOT EXISTS idx_acc_code ON accounts(code);
      CREATE INDEX IF NOT EXISTS idx_acc_name ON accounts(name);
      CREATE INDEX IF NOT EXISTS idx_tb_issue_date ON travel_bookings(issue_date);
      CREATE INDEX IF NOT EXISTS idx_tb_departure_date ON travel_bookings(departure_date);
      CREATE INDEX IF NOT EXISTS idx_tb_service_status ON travel_bookings(service_type, status);
      CREATE INDEX IF NOT EXISTS idx_tb_customer_id ON travel_bookings(customer_id);
      CREATE INDEX IF NOT EXISTS idx_tb_created_at ON travel_bookings(created_at);
      CREATE INDEX IF NOT EXISTS idx_tb_passenger_id ON travel_bookings(passenger_id);
      CREATE INDEX IF NOT EXISTS idx_tb_pnr ON travel_bookings(pnr);
      CREATE INDEX IF NOT EXISTS idx_tb_ticket ON travel_bookings(ticket_number);
      CREATE INDEX IF NOT EXISTS idx_tb_booking_num ON travel_bookings(booking_number);
      CREATE INDEX IF NOT EXISTS idx_tp_passport_exp ON travel_passengers(passport_expiry_date);
      CREATE INDEX IF NOT EXISTS idx_tp_customer_id ON travel_passengers(customer_id);
      CREATE INDEX IF NOT EXISTS idx_tp_passport ON travel_passengers(passport_number);
      CREATE INDEX IF NOT EXISTS idx_tp_phone ON travel_passengers(phone);
      CREATE INDEX IF NOT EXISTS idx_tv_status ON travel_visas(status);
      CREATE INDEX IF NOT EXISTS idx_tv_cust_id ON travel_visas(customer_id);
      CREATE INDEX IF NOT EXISTS idx_tv_pass_id ON travel_visas(passenger_id);
      CREATE INDEX IF NOT EXISTS idx_tv_supp_office ON travel_visas(supplier_office_id);
      CREATE INDEX IF NOT EXISTS idx_tv_created ON travel_visas(created_at);
      CREATE INDEX IF NOT EXISTS idx_th_check_in ON travel_hotels(check_in);
      CREATE INDEX IF NOT EXISTS idx_th_cust_id ON travel_hotels(customer_id);
      CREATE INDEX IF NOT EXISTS idx_th_status_created ON travel_hotels(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_tbus_travel_date ON travel_bus_bookings(travel_date);
      CREATE INDEX IF NOT EXISTS idx_tbus_cust_id ON travel_bus_bookings(customer_id);
      CREATE INDEX IF NOT EXISTS idx_tbus_company_id ON travel_bus_bookings(company_id);
      CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
      CREATE INDEX IF NOT EXISTS idx_orders_cust_id ON orders(customer_id);
      CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
      CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_orders_type_created ON orders(order_type, created_at);
      CREATE INDEX IF NOT EXISTS idx_orders_inv_num ON orders(invoice_number);
      CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
      CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON order_items(product_id);
      CREATE INDEX IF NOT EXISTS idx_order_items_category_id ON order_items(category_id);
      CREATE INDEX IF NOT EXISTS idx_returns_order_id ON returns(order_id);
      CREATE INDEX IF NOT EXISTS idx_returns_created_at ON returns(created_at);
      CREATE INDEX IF NOT EXISTS idx_returns_user_status ON returns(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_return_items_return_id ON return_items(return_id);
      CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
      CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
      CREATE INDEX IF NOT EXISTS idx_customers_acc_code ON customers(account_code);
      CREATE INDEX IF NOT EXISTS idx_customers_office_id ON customers(office_id);
      CREATE INDEX IF NOT EXISTS idx_customers_affiliation ON customers(affiliation_type);
      CREATE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers(name);
      CREATE INDEX IF NOT EXISTS idx_suppliers_acc_code ON suppliers(account_code);
      CREATE INDEX IF NOT EXISTS idx_vouchers_type_id ON vouchers(type, id);
      CREATE INDEX IF NOT EXISTS idx_vouchers_party ON vouchers(party_type, party_id);
      CREATE INDEX IF NOT EXISTS idx_vouchers_created ON vouchers(created_at);
      CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
      CREATE INDEX IF NOT EXISTS idx_expenses_user ON expenses(user_id);
      CREATE INDEX IF NOT EXISTS idx_cash_shifts_user_start ON cash_shifts(user_id, start_time);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_id ON audit_logs(created_at, id);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action_type);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
      CREATE INDEX IF NOT EXISTS idx_print_log_order ON print_log(order_id, receipt_type);
      CREATE INDEX IF NOT EXISTS idx_print_log_printed ON print_log(printed_at);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_prod_date ON stock_movements(product_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_ref ON stock_movements(reference_id);
      CREATE INDEX IF NOT EXISTS idx_purchase_inv_date ON purchase_invoices(invoice_date);
      CREATE INDEX IF NOT EXISTS idx_purchase_inv_supplier ON purchase_invoices(supplier_id, payment_status);
      CREATE INDEX IF NOT EXISTS idx_purchase_inv_status_rem ON purchase_invoices(payment_status, remaining_amount);
      CREATE INDEX IF NOT EXISTS idx_purchase_ord_supplier ON purchase_orders(supplier_id);
      CREATE INDEX IF NOT EXISTS idx_purchase_inv_items_inv ON purchase_invoice_items(invoice_id);
      CREATE INDEX IF NOT EXISTS idx_purchase_ord_items_po ON purchase_order_items(purchase_order_id);
      CREATE INDEX IF NOT EXISTS idx_travel_inv_cust ON travel_invoices(customer_id);
      CREATE INDEX IF NOT EXISTS idx_travel_inv_items_inv ON travel_invoice_items(invoice_id);
      CREATE INDEX IF NOT EXISTS idx_travel_contact_logs_cust ON travel_contact_logs(customer_id, id);
      CREATE INDEX IF NOT EXISTS idx_travel_docs_refs ON travel_documents(customer_id, passenger_id, booking_id, visa_id);
      CREATE INDEX IF NOT EXISTS idx_hr_attendance_emp_date ON hr_attendance(employee_id, date);
      CREATE INDEX IF NOT EXISTS idx_user_tokens_token ON user_tokens(token);
      CREATE INDEX IF NOT EXISTS idx_user_tokens_expires ON user_tokens(expires_at);
      CREATE INDEX IF NOT EXISTS idx_erp_sessions_token ON erp_sessions(token);
      CREATE INDEX IF NOT EXISTS idx_safe_tx_safe_date ON safe_transactions(safe_id, created_at);
    `);
    masterDb.pragma("optimize");
  } catch {}
  checkpointDatabase(masterDb);

  // Defer heavy startup backup off critical boot path and skip if a startup backup was created in the last 12 hours
  if (!startupBackupTimer) {
    startupBackupTimer = setTimeout(() => {
      startupBackupTimer = null;
      if (isDbClosed) return;
      try {
        const backupDir = path.join(path.dirname(dbPath), "sync-backups");
        let recentStartupExists = false;
        if (existsSync(backupDir)) {
          const nowMs = Date.now();
          const twelveHours = 12 * 3600 * 1000;
          const files = readdirSync(backupDir).filter((f) => f.startsWith("pos-startup-") && f.endsWith(".db")).sort();
          if (files.length > 0) {
            const latest = files[files.length - 1];
            const mtime = statSync(path.join(backupDir, latest)).mtimeMs;
            if (nowMs - mtime < twelveHours) recentStartupExists = true;
          }
        }
        if (!recentStartupExists) {
          createSafeDatabaseBackup("startup", dbPath);
        }
      } catch {}
    }, 8000);
    startupBackupTimer.unref?.();
  }

  // Schedule periodic background database maintenance (every 6 hours) + passive WAL checkpoint every 5 minutes
  if (!maintenanceTimer) {
    const initialMaintTimer = setTimeout(() => {
      if (isDbClosed) return;
      try {
        runDatabaseMaintenance(masterDb);
      } catch {}
    }, 15000);
    initialMaintTimer.unref?.();
    maintenanceTimer = setInterval(() => {
      if (isDbClosed) return;
      try {
        runDatabaseMaintenance(masterDb);
      } catch {}
    }, 6 * 3600 * 1000);
    maintenanceTimer.unref?.();
  }
  if (!walCheckpointTimer) {
    walCheckpointTimer = setInterval(() => {
      if (isDbClosed) return;
      try {
        masterDb.pragma("wal_checkpoint(PASSIVE)");
      } catch {}
    }, 5 * 60 * 1000);
    walCheckpointTimer.unref?.();
  }
}

export function ensureMasterTenantRecord(tid: number, providedTenantDb?: DatabaseWrapper): void {
  if (!Number.isInteger(tid) || tid <= 1) return;
  const existingTenant = masterDb.prepare("SELECT id FROM cloud_tenants WHERE id = ?").get(tid) as any;
  if (existingTenant) return;

  const tDb = providedTenantDb || getTenantDb(tid, true);
  let tenantCode = `OMNI-${String(tid).padStart(4, "0")}`;
  let companyName = `مؤسسة عميل #${tid}`;
  try {
    const cfg = tDb.prepare("SELECT tenant_code, company_name FROM sync_runtime_config WHERE id = 1").get() as any;
    if (cfg?.tenant_code) tenantCode = String(cfg.tenant_code);
    if (cfg?.company_name) companyName = String(cfg.company_name);
  } catch {}
  try {
    const sName = (tDb.prepare("SELECT value FROM settings WHERE key = 'businessName'").get() as any)?.value;
    const sCode = (tDb.prepare("SELECT value FROM settings WHERE key = 'tenantCode'").get() as any)?.value;
    if (sName && (!companyName || companyName.startsWith("مؤسسة عميل"))) companyName = String(sName);
    if (sCode && (!tenantCode || tenantCode.startsWith("OMNI-0"))) tenantCode = String(sCode);
  } catch {}

  masterDb.prepare(`
    INSERT OR IGNORE INTO cloud_tenants (
      id, tenant_code, company_name, package_name, subscription_status, license_status,
      license_key, license_start_date, license_expires_at, max_users, max_devices, allow_local_desktop
    ) VALUES (?, ?, ?, 'enterprise', 'active', 'active', ?, date('now', 'localtime'), date('now', 'localtime', '+1 year'), 50, 10, 1)
  `).run(tid, tenantCode, companyName, `TENANT-${tid}-${tenantCode}`);
}

export function reconcileTenantRegistryFromDisk() {
  try {
    const tenantsDir = path.join(getDbDir(), "tenants");
    if (!existsSync(tenantsDir)) return;
    const files = readdirSync(tenantsDir).filter((f) => /^tenant_(\d+)\.db$/i.test(f));
    let modified = false;
    for (const file of files) {
      const m = file.match(/^tenant_(\d+)\.db$/i);
      const tid = m ? Number(m[1]) : 0;
      if (!Number.isInteger(tid) || tid <= 1) continue;
      try {
        const tDb = getTenantDb(tid, true);
        const beforeTenant = masterDb.prepare("SELECT id FROM cloud_tenants WHERE id = ?").get(tid) as any;
        ensureMasterTenantRecord(tid, tDb);
        if (!beforeTenant) modified = true;

        const tUsers = tDb.prepare("SELECT * FROM users WHERE LOWER(TRIM(role)) != 'developer'").all() as any[];
        for (const tu of tUsers) {
          if (!tu?.username) continue;
          const existingMaster = masterDb
            .prepare("SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))")
            .get(tu.username) as any;
          if (!existingMaster) {
            masterDb.prepare(`
              INSERT OR IGNORE INTO users (
                username, password_hash, name, role, active, can_discount, tenant_id,
                email, phone, status, full_name, allowed_modules, branch_id, default_branch_id,
                must_change_password, can_access_all_branches, perm_approve, perm_export, perm_audit
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
            `).run(
              tu.username,
              tu.password_hash,
              tu.name || tu.username,
              tu.role || "admin",
              tu.active ? 1 : 0,
              tu.can_discount ? 1 : 0,
              tid,
              tu.email ?? null,
              tu.phone ?? null,
              tu.status ?? (tu.active ? "نشط" : "معطل"),
              tu.full_name ?? tu.name ?? tu.username,
              tu.allowed_modules ?? null,
              Number(tu.default_branch_id || tu.branch_id || 1),
              tu.must_change_password ? 1 : 0,
              tu.can_access_all_branches ? 1 : 0,
              tu.perm_approve ? 1 : 0,
              tu.perm_export !== undefined ? (tu.perm_export ? 1 : 0) : 1,
              tu.perm_audit ? 1 : 0
            );
            modified = true;
          }
        }
        checkpointDatabase(tDb);
      } catch (tErr) {
        console.warn(`reconcileTenantRegistryFromDisk warning for ${file}:`, tErr);
      }
    }
    if (modified) {
      checkpointDatabase(masterDb);
    }
  } catch (err) {
    console.warn("reconcileTenantRegistryFromDisk error:", err);
  }
}

try {
  runDatabaseStartupInitialization();
} catch (startupErr: any) {
  const errMsg = String(startupErr?.message || startupErr).toLowerCase();
  if (errMsg.includes("malformed") || errMsg.includes("corrupt") || errMsg.includes("orphan index") || errMsg.includes("disk i/o error")) {
    console.warn("[Database Recovery] Malformed schema or orphan index detected during startup initialization:", errMsg);
    try {
      dbInstance.close();
    } catch {}
    const stamp = Date.now();
    try {
      if (existsSync(dbPath)) {
        renameSync(dbPath, `${dbPath}.corrupt.${stamp}`);
      }
      if (existsSync(`${dbPath}-wal`)) {
        renameSync(`${dbPath}-wal`, `${dbPath}-wal.corrupt.${stamp}`);
      }
      if (existsSync(`${dbPath}-shm`)) {
        renameSync(`${dbPath}-shm`, `${dbPath}-shm.corrupt.${stamp}`);
      }
      console.warn(`Quarantined malformed database to ${dbPath}.corrupt.${stamp} and reinitializing fresh database.`);
    } catch (qErr) {
      console.error("Failed to quarantine malformed database safely:", qErr);
    }
    dbInstance = new DatabaseWrapper(dbPath);
    applySafePragmas(dbInstance);
    // Retry initialization once on fresh database
    runDatabaseStartupInitialization();
  } else {
    throw startupErr;
  }
}

export function createTenantDatabase(tenantId: number, opts: {
  companyName: string;
  tenantCode: string;
  adminUsername: string;
  adminPasswordHash: string;
  adminName: string;
  licenseExpiresAt: string;
  maxDevices: number;
}): void {
  if (!tenantId || tenantId <= 1) {
    throw new Error("Cannot create isolated database for invalid or main tenantId");
  }
  creatingTenants.add(tenantId);
  try {
    const tPath = getTenantDbPath(tenantId);
    const tDbExistedBefore = existsSync(tPath);
    const tDb = getTenantDb(tenantId, true);
    if (tDb === masterDb) {
      throw new Error("Refusing to initialize tenant database on masterDb");
    }
    runWithTenant(tenantId, () => {
      initSchema();
      runMigrations();
      ensureDefaultAccountingChart();
      fixTravelForeignKeys();
      ensureTravelHotelsColumns();
      ensureTravelBusBookingsColumns();
      ensureTravelVisasColumns();
      ensureTravelEmbassiesTable();
      runMultiBranchMigrations(tDb);
      initHybridCoreTables(tDb, path.dirname(tPath), tenantId);

      // Check if tenant DB already holds real operational data before touching users/website branding
      let hasExistingOperationalUsers = false;
      if (tDbExistedBefore) {
        try {
          const existingCount = (tDb.prepare("SELECT COUNT(*) as c FROM users WHERE LOWER(TRIM(username)) != 'admin' AND LOWER(TRIM(username)) != 'developer'").get() as { c: number })?.c || 0;
          const existingOrders = (tDb.prepare("SELECT COUNT(*) as c FROM orders").get() as { c: number })?.c || 0;
          const existingBookings = (tDb.prepare("SELECT COUNT(*) as c FROM travel_bookings").get() as { c: number })?.c || 0;
          hasExistingOperationalUsers = existingCount > 0 || existingOrders > 0 || existingBookings > 0;
        } catch {}
      }

      try {
        tDb.prepare("INSERT OR REPLACE INTO settings (key, value, tenant_id) VALUES ('businessName', ?, ?)").run(opts.companyName, tenantId);
        tDb.prepare("INSERT OR REPLACE INTO settings (key, value, tenant_id) VALUES ('tenantCode', ?, ?)").run(opts.tenantCode, tenantId);
      } catch {
        tDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('businessName', ?)").run(opts.companyName);
      }

      try {
        tDb.prepare(`
          INSERT OR IGNORE INTO travel_system_settings (id, company_name_ar, company_name_en, default_currency, vat_percentage)
          VALUES (1, ?, ?, 'SAR', 15.0)
        `).run(opts.companyName, opts.companyName);
      } catch {}

      // Seed isolated default website branding only when brand new
      if (!hasExistingOperationalUsers) {
        try {
          tDb.prepare(`
            UPDATE website_settings SET
              tenant_id = ?,
              site_name = ?,
              bank_account_name = ?,
              topbar_announcement = ?,
              hero_title_3 = ?,
              footer_copyright = ?,
              logo_url = '',
              itqan_logo_url = '',
              system_logo_url = '',
              primary_color = '#0D6EFD',
              secondary_color = '#F59E0B',
              button_color = '#0D6EFD',
              button_hover_color = '#0B5ED7',
              background_color = '#F8FAFC',
              card_bg_color = '#FFFFFF',
              text_primary_color = '#0F172A',
              text_secondary_color = '#475569',
              link_color = '#0D6EFD',
              border_color = '#E2E8F0',
              navbar_bg_color = '#FFFFFF',
              footer_bg_color = '#0F294A',
              design_style = 'modern',
              theme_mode = 'light',
              font_family = 'Tajawal',
              has_unpublished_changes = 0,
              draft_config_json = ''
            WHERE id = 1
          `).run(
            tenantId,
            opts.companyName,
            opts.companyName,
            `${opts.companyName} • بوابة السفر والسياحة المعتمدة`,
            `مع ${opts.companyName}`,
            `جميع الحقوق محفوظة © ${new Date().getFullYear()} ${opts.companyName}.`
          );
        } catch {}
      }

      // Ensure basic default branch, safe & currency
      try {
        const brCount = (tDb.prepare("SELECT COUNT(*) as c FROM branches").get() as any)?.c || 0;
        if (brCount === 0) {
          tDb.prepare("INSERT INTO branches (id, name, address, phone, active) VALUES (1, 'الفرع الرئيسي', 'المقر الرئيسي', '', 1)").run();
        }
        const curCount = (tDb.prepare("SELECT COUNT(*) as c FROM currencies").get() as any)?.c || 0;
        if (curCount === 0) {
          tDb.prepare("INSERT INTO currencies (code, name_ar, name_en, symbol, exchange_rate, is_default, active) VALUES ('SAR', 'ريال سعودي', 'Saudi Riyal', 'ر.س', 1.0, 1, 1)").run();
          tDb.prepare("INSERT INTO currencies (code, name_ar, name_en, symbol, exchange_rate, is_default, active) VALUES ('USD', 'دولار أمريكي', 'US Dollar', '$', 3.75, 0, 1)").run();
        }
        const safeCount = (tDb.prepare("SELECT COUNT(*) as c FROM safes").get() as any)?.c || 0;
        if (safeCount === 0) {
          tDb.prepare("INSERT INTO safes (name, balance, branch_id, active) VALUES ('الصندوق الرئيسي', 0, 1, 1)").run();
        }
        const roleCount = (tDb.prepare("SELECT COUNT(*) as c FROM role_permissions").get() as any)?.c || 0;
        if (roleCount === 0) {
          tDb.prepare("INSERT OR IGNORE INTO role_permissions (role, can_void_bills, can_view_cost, can_change_currencies, can_approve_returns, can_open_close_safe, can_transfer_funds, can_edit_products, can_delete_orders) VALUES ('admin', 1, 1, 1, 1, 1, 1, 1, 1)").run();
        }
      } catch {}

      // Insert Tenant Admin User cleanly into Tenant DB without erasing pre-existing real users
      tDb.pragma("foreign_keys = OFF");
      try {
        if (!hasExistingOperationalUsers) {
          tDb.prepare("DELETE FROM users WHERE LOWER(TRIM(username)) != LOWER(TRIM(?))").run(opts.adminUsername);
        }
        const existingAdmin = tDb
          .prepare("SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))")
          .get(opts.adminUsername) as { id: number } | undefined;
        if (!existingAdmin) {
          tDb.prepare(`
            INSERT INTO users (
              username, password_hash, name, role, active, can_discount, tenant_id,
              perm_create_invoice, perm_edit_invoice, perm_cancel_invoice, perm_return, perm_view_prices, perm_view_profits,
              perm_edit_stock, perm_stocktake, perm_edit_entries, perm_close_periods, perm_view_salaries
            ) VALUES (?, ?, ?, 'admin', 1, 1, ?, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1)
          `).run(opts.adminUsername, opts.adminPasswordHash, opts.adminName, tenantId);
        } else {
          tDb.prepare("UPDATE users SET password_hash = ?, name = ?, active = 1, role = 'admin', tenant_id = ? WHERE id = ?").run(
            opts.adminPasswordHash,
            opts.adminName,
            tenantId,
            existingAdmin.id
          );
        }
      } finally {
        tDb.pragma("foreign_keys = ON");
      }

      // Update runtime config in tenant DB with tenant company info
      tDb.prepare(`
        UPDATE sync_runtime_config
        SET tenant_id = ?, tenant_code = ?, company_name = ?, mode = 'cloud', is_bootstrapped = 1
        WHERE id = 1
      `).run(tenantId, opts.tenantCode, opts.companyName);

      runRegisteredTenantSchemaInitializers();
      initializedTenantSchemas.add(tenantId);
      ensureSyncMetadataAndTriggers(tDb, tenantId, true);
      checkpointDatabase(tDb);
      checkpointDatabase(masterDb);
      markPostgresDbDirty(`tenant_${tenantId}`, 150);
      markPostgresDbDirty("master", 150);
    }, { forceIsolated: true });
  } finally {
    creatingTenants.delete(tenantId);
  }
}

export function deleteTenantDatabase(tenantId: number): void {
  if (!tenantId || tenantId <= 1) {
    throw new Error("لا يمكن حذف قاعدة البيانات الرئيسية للنظام");
  }
  const pooled = tenantDbPool.get(tenantId);
  if (pooled) {
    try {
      pooled.close();
    } catch {}
    tenantDbPool.delete(tenantId);
  }
  initializedTenantSchemas.delete(tenantId);

  const tPath = getTenantDbPath(tenantId);
  for (const f of [tPath, `${tPath}-wal`, `${tPath}-shm`]) {
    if (existsSync(f)) {
      try {
        unlinkSync(f);
      } catch {}
    }
  }
  void removePostgresTenantSnapshot(tenantId);
  markPostgresDbDirty("master", 150);
}

export function createDoubleEntryJournal(
  entryDate: string,
  description: string,
  sourceType: string,
  sourceId: number,
  lines: { account_code: string; debit: number; credit: number; description?: string; currency?: string; exchange_rate?: number; foreign_amount?: number; cost_center_id?: number }[],
  meta?: { currency?: string; currency_rate?: number; reference_no?: string; doc_type?: string; cost_center_id?: number; entry_class?: string; tx_code?: string; attachments?: string; branch_id?: number }
): number {
  const totalDebit = lines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
  const totalCredit = lines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0);

  // Allow small rounding tolerance, balance it
  const diff = Math.abs(totalDebit - totalCredit);
  if (diff > 0.01) {
    throw new Error(`القيد غير متزن! إجمالي المدين: ${totalDebit}، إجمالي الدائن: ${totalCredit}`);
  }

  const cleanDate = entryDate || new Date().toISOString().slice(0, 10);

  return db.transaction(() => {
    // Check if date falls in a closed fiscal period
    const closedPeriod = db.prepare(`
      SELECT name FROM fiscal_periods 
      WHERE status = 'closed' 
      AND ? BETWEEN start_date AND end_date
    `).get(cleanDate) as { name: string } | undefined;

    if (closedPeriod) {
      throw new Error(`لا يمكن تسجيل القيد في تاريخ ${cleanDate} لأن الفترة المالية "${closedPeriod.name}" مغلقة.`);
    }

    // O(1) sequential entry number using MAX(id) + collision guard
    const maxRow = db.prepare("SELECT COALESCE(MAX(id), 0) as max_id FROM journal_entries").get() as { max_id: number };
    let seq = Number(maxRow?.max_id || 0) + 1;
    let entryNumber = `JV-${String(seq).padStart(5, "0")}`;
    while (db.prepare("SELECT 1 FROM journal_entries WHERE entry_number = ? LIMIT 1").get(entryNumber)) {
      seq++;
      entryNumber = `JV-${String(seq).padStart(5, "0")}`;
    }

    const entryBranchId = meta?.branch_id && Number(meta.branch_id) > 0 ? Number(meta.branch_id) : 1;

    const entryRes = db.prepare(`
      INSERT INTO journal_entries (
        entry_number, entry_date, description, source_type, source_id,
        currency, currency_rate, reference_no, doc_type, cost_center_id, entry_class, tx_code, attachments, branch_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entryNumber,
      cleanDate,
      description,
      sourceType,
      sourceId,
      meta?.currency || "SAR",
      meta?.currency_rate || 1.0,
      meta?.reference_no || null,
      meta?.doc_type || "قيد عادي",
      meta?.cost_center_id || null,
      meta?.entry_class || "عام",
      meta?.tx_code || null,
      meta?.attachments || null,
      entryBranchId
    );

    const entryId = entryRes.lastInsertRowid as number;
    const stmtGetAcc = db.prepare("SELECT id, type FROM accounts WHERE code = ?");
    const stmtInsertLine = db.prepare(`
      INSERT INTO journal_entry_lines (
        journal_entry_id, account_id, account_code, debit, credit, description,
        currency, exchange_rate, foreign_amount, cost_center_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const stmtUpdBal = db.prepare("UPDATE accounts SET balance = balance + ? WHERE id = ?");

    for (const line of lines) {
      const acc = stmtGetAcc.get(line.account_code) as { id: number; type: string } | undefined;
      if (!acc) {
        throw new Error(`الحساب ذو الرمز ${line.account_code} غير موجود في دليل الحسابات!`);
      }

      stmtInsertLine.run(
        entryId,
        acc.id,
        line.account_code,
        Number(line.debit) || 0,
        Number(line.credit) || 0,
        line.description || null,
        line.currency || meta?.currency || "SAR",
        Number(line.exchange_rate) || 1.0,
        Number(line.foreign_amount) || 0,
        line.cost_center_id || null
      );

      const isDebitNormal = ["asset", "expense", "cogs", "wastage"].includes(acc.type);
      const amountChange = isDebitNormal
        ? ((Number(line.debit) || 0) - (Number(line.credit) || 0))
        : ((Number(line.credit) || 0) - (Number(line.debit) || 0));

      stmtUpdBal.run(amountChange, acc.id);
    }

    return entryId;
  })();
}

export function updateDoubleEntryJournal(
  entryId: number,
  entryDate: string,
  description: string,
  lines: { account_code: string; debit: number; credit: number; description?: string; currency?: string; exchange_rate?: number; foreign_amount?: number; cost_center_id?: number }[],
  meta?: { currency?: string; currency_rate?: number; reference_no?: string; doc_type?: string; cost_center_id?: number; entry_class?: string; tx_code?: string; attachments?: string }
): void {
  const totalDebit = lines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
  const totalCredit = lines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0);

  const diff = Math.abs(totalDebit - totalCredit);
  if (diff > 0.01) {
    throw new Error(`القيد غير متزن! إجمالي المدين: ${totalDebit}، إجمالي الدائن: ${totalCredit}`);
  }

  db.transaction(() => {
    const existing = db.prepare("SELECT * FROM journal_entries WHERE id = ?").get(entryId) as any;
    if (!existing) {
      throw new Error("القيد المحاسبي غير موجود للتعديل!");
    }

    const cleanDate = entryDate || existing.entry_date;

    const oldLines = db.prepare(`
      SELECT l.*, a.type as account_type
      FROM journal_entry_lines l
      JOIN accounts a ON a.id = l.account_id
      WHERE l.journal_entry_id = ?
    `).all(entryId) as any[];

    const stmtRevBal = db.prepare("UPDATE accounts SET balance = balance - ? WHERE id = ?");
    for (const oldLine of oldLines) {
      const isDebitNormal = ["asset", "expense", "cogs", "wastage"].includes(oldLine.account_type);
      const amountChange = isDebitNormal
        ? (oldLine.debit - oldLine.credit)
        : (oldLine.credit - oldLine.debit);

      stmtRevBal.run(amountChange, oldLine.account_id);
    }

    db.prepare("DELETE FROM journal_entry_lines WHERE journal_entry_id = ?").run(entryId);

    db.prepare(`
      UPDATE journal_entries
      SET entry_date = ?, description = ?, currency = ?, currency_rate = ?, reference_no = ?, doc_type = ?, cost_center_id = ?, entry_class = ?, tx_code = ?, attachments = ?
      WHERE id = ?
    `).run(
      cleanDate,
      description,
      meta?.currency || existing.currency || "SAR",
      meta?.currency_rate || existing.currency_rate || 1.0,
      meta?.reference_no !== undefined ? meta.reference_no : existing.reference_no,
      meta?.doc_type || existing.doc_type || "قيد عادي",
      meta?.cost_center_id !== undefined ? meta.cost_center_id : existing.cost_center_id,
      meta?.entry_class || existing.entry_class || "عام",
      meta?.tx_code !== undefined ? meta.tx_code : existing.tx_code,
      meta?.attachments !== undefined ? meta.attachments : existing.attachments,
      entryId
    );

    const stmtGetAcc = db.prepare("SELECT id, type FROM accounts WHERE code = ?");
    const stmtInsertLine = db.prepare(`
      INSERT INTO journal_entry_lines (
        journal_entry_id, account_id, account_code, debit, credit, description,
        currency, exchange_rate, foreign_amount, cost_center_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const stmtAddBal = db.prepare("UPDATE accounts SET balance = balance + ? WHERE id = ?");

    for (const line of lines) {
      const acc = stmtGetAcc.get(line.account_code) as { id: number; type: string } | undefined;
      if (!acc) {
        throw new Error(`الحساب ذو الرمز ${line.account_code} غير موجود في دليل الحسابات!`);
      }

      stmtInsertLine.run(
        entryId,
        acc.id,
        line.account_code,
        Number(line.debit) || 0,
        Number(line.credit) || 0,
        line.description || null,
        line.currency || meta?.currency || existing.currency || "SAR",
        Number(line.exchange_rate) || 1.0,
        Number(line.foreign_amount) || 0,
        line.cost_center_id || null
      );

      const isDebitNormal = ["asset", "expense", "cogs", "wastage"].includes(acc.type);
      const amountChange = isDebitNormal
        ? ((Number(line.debit) || 0) - (Number(line.credit) || 0))
        : ((Number(line.credit) || 0) - (Number(line.debit) || 0));

      stmtAddBal.run(amountChange, acc.id);
    }
  })();
}

export function deleteDoubleEntryJournal(entryId: number): void {
  db.transaction(() => {
    const existing = db.prepare("SELECT * FROM journal_entries WHERE id = ?").get(entryId) as any;
    if (!existing) {
      throw new Error("القيد غير موجود للحذف!");
    }

    const oldLines = db.prepare(`
      SELECT l.*, a.type as account_type
      FROM journal_entry_lines l
      JOIN accounts a ON a.id = l.account_id
      WHERE l.journal_entry_id = ?
    `).all(entryId) as any[];

    const stmtRevBal = db.prepare("UPDATE accounts SET balance = balance - ? WHERE id = ?");
    for (const oldLine of oldLines) {
      const isDebitNormal = ["asset", "expense", "cogs", "wastage"].includes(oldLine.account_type);
      const amountChange = isDebitNormal
        ? (oldLine.debit - oldLine.credit)
        : (oldLine.credit - oldLine.debit);

      stmtRevBal.run(amountChange, oldLine.account_id);
    }

    db.prepare("DELETE FROM journal_entry_lines WHERE journal_entry_id = ?").run(entryId);
    db.prepare("DELETE FROM journal_entries WHERE id = ?").run(entryId);
  })();
}

export function deleteDoubleEntryJournalBySource(sourceType: string, sourceId: number): void {
  const entries = db.prepare("SELECT id FROM journal_entries WHERE source_type = ? AND source_id = ?").all(sourceType, sourceId) as { id: number }[];
  for (const entry of entries) {
    try {
      deleteDoubleEntryJournal(entry.id);
    } catch (err) {
      console.error(`Error deleting journal entry #${entry.id} for ${sourceType}:${sourceId}:`, err);
    }
  }
}

export function seedWorkReportsAndPDFData(): void {
  try {
    syncSupplierAccounts();
  } catch (err) {
    console.error("seedWorkReportsAndPDFData error:", err);
  }
}

export function ensure4WhatsAppConfigTable(dbInstance: any) {
  const repairOrphanSchemaObjects = (rawDb: any) => {
    if (!rawDb || typeof rawDb.exec !== "function") return;
    try {
      rawDb.exec(`
        PRAGMA writable_schema = ON;
        DELETE FROM sqlite_master
        WHERE type IN ('index', 'trigger')
          AND (
            tbl_name NOT IN (SELECT name FROM sqlite_master WHERE type = 'table')
            OR sql LIKE '%_old%'
            OR (sql LIKE '%travel_whatsapp_automation_config%' AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'travel_whatsapp_automation_config'))
          );
        PRAGMA writable_schema = OFF;
        PRAGMA writable_schema = RESET;
      `);
    } catch {
      try {
        rawDb.exec("PRAGMA writable_schema = OFF; PRAGMA writable_schema = RESET;");
      } catch {}
    }
    try {
      rawDb.exec("REINDEX;");
    } catch {}
  };

  const runEnsure = () => {
    const rawDb = dbInstance?.db || dbInstance;
    const execMethod = typeof dbInstance.exec === "function" ? dbInstance.exec.bind(dbInstance) : (sql: string) => rawDb.exec(sql);
    const prepareMethod = typeof dbInstance.prepare === "function" ? dbInstance.prepare.bind(dbInstance) : (sql: string) => rawDb.prepare(sql);

    try { execMethod("PRAGMA busy_timeout = 15000;"); } catch {}

    // Ensure travel_whatsapp_automation_config exists first to prevent orphan index/trigger errors
    try {
      execMethod(`
        CREATE TABLE IF NOT EXISTS travel_whatsapp_automation_config (
          id INTEGER PRIMARY KEY DEFAULT 1,
          is_active INTEGER DEFAULT 1,
          content_type TEXT DEFAULT 'text_and_pdf',
          schedule_mode TEXT DEFAULT 'registration_time',
          scheduled_time TEXT DEFAULT '22:00',
          custom_date TEXT,
          enable_intro_message INTEGER DEFAULT 1,
          intro_message_text TEXT DEFAULT 'السلام عليكم ورحمة الله وبركاته، الأخ/الأخت الكريم/ة.. تحية طيبة من وكالة أومني فلاي، نرفق لكم تفاصيل حجزكم ومستندات الجواز والتأشيرة:',
          target_group TEXT DEFAULT 'all',
          anti_ban_delay_sec INTEGER DEFAULT 3,
          agency_sender TEXT DEFAULT '966500000000',
          auto_apply_on_new_passenger INTEGER DEFAULT 1,
          is_authorized INTEGER DEFAULT 1,
          authorized_at TEXT,
          client_type TEXT DEFAULT 'desktop',
          updated_at TEXT DEFAULT (datetime('now', 'localtime'))
        );
      `);
    } catch (e: any) {
      if (String(e?.message || e).includes("malformed database schema")) {
        repairOrphanSchemaObjects(rawDb);
      }
    }

    execMethod(`
      CREATE TABLE IF NOT EXISTS travel_4whatsapp_config (
        id INTEGER PRIMARY KEY DEFAULT 1,
        company_code TEXT DEFAULT '',
        username TEXT DEFAULT '',
        password TEXT DEFAULT '',
        phone_number TEXT DEFAULT '',
        display_phone_number TEXT DEFAULT '',
        country_code TEXT DEFAULT '967',
        api_endpoint TEXT DEFAULT 'https://api2.4whatsapp.com/api/Agent_Client_',
        is_authenticated INTEGER DEFAULT 0,
        session_status TEXT DEFAULT 'pending_login',
        qr_data TEXT DEFAULT '',
        pairing_code TEXT DEFAULT '',
        account_name TEXT DEFAULT 'وكالة أومني فلاي - 4WhatsApp Gateway',
        balance_conversations INTEGER DEFAULT 0,
        daily_sent_count INTEGER DEFAULT 0,
        daily_limit INTEGER DEFAULT 1000,
        last_login_at TEXT DEFAULT (datetime('now', 'localtime')),
        last_scan_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        days_remaining INTEGER DEFAULT 0,
        last_verified_at TEXT DEFAULT '',
        last_verification_error TEXT DEFAULT ''
      );
    `);

    const existingCols = new Set(
      (prepareMethod("PRAGMA table_info(travel_4whatsapp_config)").all() as any[]).map((c: any) => String(c.name))
    );
    if (!existingCols.has("days_remaining")) {
      try { prepareMethod("ALTER TABLE travel_4whatsapp_config ADD COLUMN days_remaining INTEGER DEFAULT 0").run(); } catch {}
    }
    if (!existingCols.has("last_verified_at")) {
      try { prepareMethod("ALTER TABLE travel_4whatsapp_config ADD COLUMN last_verified_at TEXT DEFAULT ''").run(); } catch {}
    }
    if (!existingCols.has("last_verification_error")) {
      try { prepareMethod("ALTER TABLE travel_4whatsapp_config ADD COLUMN last_verification_error TEXT DEFAULT ''").run(); } catch {}
    }
    if (!existingCols.has("api_endpoint")) {
      try { prepareMethod("ALTER TABLE travel_4whatsapp_config ADD COLUMN api_endpoint TEXT DEFAULT 'https://api2.4whatsapp.com/api/Agent_Client_'").run(); } catch {}
    }
    if (!existingCols.has("dispatch_mode")) {
      try { prepareMethod("ALTER TABLE travel_4whatsapp_config ADD COLUMN dispatch_mode TEXT DEFAULT 'auto'").run(); } catch {}
    }

    const existingRow = prepareMethod("SELECT id FROM travel_4whatsapp_config WHERE id = 1").get();
    if (!existingRow) {
      prepareMethod(`
        INSERT OR IGNORE INTO travel_4whatsapp_config (
          id, company_code, username, password, phone_number, display_phone_number, country_code,
          api_endpoint, is_authenticated, session_status, qr_data, pairing_code, account_name,
          balance_conversations, daily_sent_count, daily_limit, last_login_at, last_scan_at
        ) VALUES (
          1, '', '', '', '', '', '967',
          'https://api2.4whatsapp.com/api/Agent_Client_', 0, 'pending_login',
          '', '', 'وكالة أومني فلاي - 4WhatsApp Gateway',
          0, 0, 1000, datetime('now', 'localtime'), datetime('now', 'localtime')
        )
      `).run();
    }
  };

  try {
    runEnsure();
  } catch (e: any) {
    const rawDb = dbInstance?.db || dbInstance;
    const msg = String(e?.message || e);
    try {
      if (msg.includes("malformed") || msg.includes("disk image")) {
        const execMethod = typeof dbInstance.exec === "function" ? dbInstance.exec.bind(dbInstance) : (sql: string) => rawDb.exec(sql);
        try { execMethod("DROP TABLE IF EXISTS travel_4whatsapp_config;"); } catch {}
      }
      repairOrphanSchemaObjects(rawDb);
      runEnsure();
    } catch {}
  }
}

export function recordSafeTransaction(params: {
  safe_id: number;
  safe_name?: string;
  user_id?: number | null;
  user_name?: string;
  amount: number;
  currency?: string;
  statement: string;
  reference_number?: string | null;
  operation_type: string;
  date?: string;
}): void {
  try {
    const safeRow = db.prepare("SELECT id, name, currency FROM safes WHERE id = ?").get(params.safe_id) as any;
    const safeName = params.safe_name || safeRow?.name || `خزينة #${params.safe_id}`;
    const maxRow = db.prepare("SELECT COALESCE(MAX(id), 0) + 1 as next_num FROM safe_transactions").get() as { next_num: number };
    const trxNum = `TRX-SAF-${String(maxRow?.next_num || 1).padStart(5, "0")}`;
    const dateExpr = params.date ? params.date : null;
    if (dateExpr) {
      db.prepare(`
        INSERT INTO safe_transactions (transaction_number, safe_id, safe_name, date, user_id, user_name, amount, currency, statement, reference_number, operation_type)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        trxNum,
        params.safe_id,
        safeName,
        dateExpr,
        params.user_id || null,
        params.user_name || "النظام",
        Math.abs(Number(params.amount || 0)),
        params.currency || safeRow?.currency || "ريال",
        params.statement,
        params.reference_number || null,
        params.operation_type
      );
    } else {
      db.prepare(`
        INSERT INTO safe_transactions (transaction_number, safe_id, safe_name, date, user_id, user_name, amount, currency, statement, reference_number, operation_type)
        VALUES (?, ?, ?, datetime('now', 'localtime'), ?, ?, ?, ?, ?, ?, ?)
      `).run(
        trxNum,
        params.safe_id,
        safeName,
        params.user_id || null,
        params.user_name || "النظام",
        Math.abs(Number(params.amount || 0)),
        params.currency || safeRow?.currency || "ريال",
        params.statement,
        params.reference_number || null,
        params.operation_type
      );
    }
  } catch (err: any) {
    console.error("Error recording safe transaction:", err?.message || err);
  }
}


