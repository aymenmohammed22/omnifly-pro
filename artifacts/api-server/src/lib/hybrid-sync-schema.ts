import crypto from "node:crypto";
import { getOrCreatePersistentInstallationId } from "./hybrid-crypto";

export const HYBRID_DB_VERSION = "2.2.0";

export interface SyncTableConfig {
  table: string;
  pk: "id" | "key" | "role" | "branch_id";
  textPk?: boolean;
  naturalKey?: string | string[];
  immutableFinancial?: boolean;
  fkMap?: Record<string, string>;
}

/**
 * Strict topological order (parents before children) for safe bootstrap & delta application.
 */
export const SYNC_TABLES_ORDERED: SyncTableConfig[] = [
  // Tier 1: Settings, Branches, Roles, Users, Currencies
  { table: "settings", pk: "key", naturalKey: "key" },
  { table: "travel_system_settings", pk: "id" },
  { table: "document_print_settings", pk: "id" },
  { table: "document_numbering_config", pk: "id", naturalKey: "doc_type" },
  { table: "currencies", pk: "id", naturalKey: "code" },
  { table: "branches", pk: "id" },
  { table: "role_permissions", pk: "role", naturalKey: "role" },
  { table: "users", pk: "id", naturalKey: "username" },
  { table: "travel_notification_automations", pk: "id" },
  { table: "travel_notification_templates", pk: "id" },
  { table: "website_settings", pk: "id" },
  { table: "website_custom_services", pk: "id" },
  { table: "website_promotions", pk: "id" },
  { table: "website_theme_history", pk: "id" },
  { table: "website_contents", pk: "id", fkMap: { branch_id: "branches" } },
  { table: "website_branch_configs", pk: "branch_id", naturalKey: "branch_id", fkMap: { branch_id: "branches" } },
  {
    table: "website_branch_service_overrides",
    pk: "id",
    naturalKey: ["service_source", "service_ref_id", "branch_id"],
    fkMap: { branch_id: "branches" },
  },
  {
    table: "website_branch_user_permissions",
    pk: "id",
    naturalKey: ["user_id", "branch_id"],
    fkMap: { user_id: "users", branch_id: "branches" },
  },
  {
    table: "website_central_service_policies",
    pk: "id",
    naturalKey: ["service_source", "service_ref_id"],
  },
  {
    table: "website_transaction_transfers",
    pk: "id",
    fkMap: { from_branch_id: "branches", to_branch_id: "branches" },
  },

  // Tier 2: Accounting COA, Safes, Banks, CRM, Catalogs
  { table: "accounts", pk: "id", naturalKey: "code" },
  { table: "safes", pk: "id", fkMap: { branch_id: "branches" } },
  { table: "bank_accounts", pk: "id" },
  { table: "cost_centers", pk: "id", naturalKey: "code" },
  { table: "categories", pk: "id" },
  { table: "products", pk: "id", naturalKey: "number", fkMap: { category_id: "categories" } },
  { table: "customers", pk: "id" },
  { table: "suppliers", pk: "id" },
  { table: "travel_suppliers", pk: "id", naturalKey: "supplier_code" },
  { table: "travel_airlines", pk: "id" },
  { table: "travel_airports", pk: "id" },
  { table: "travel_hotels_db", pk: "id" },
  { table: "travel_visa_types", pk: "id" },
  { table: "travel_transport_companies", pk: "id" },
  { table: "hr_departments", pk: "id" },
  { table: "hr_employees", pk: "id", fkMap: { department_id: "hr_departments", branch_id: "branches" } },

  // Tier 3: Travel Operational Records, POS, Bookings, Visas, Hotels, Passengers
  { table: "travel_embassies", pk: "id" },
  { table: "travel_visa_engine_countries", pk: "id", naturalKey: "code" },
  { table: "travel_visa_engine_categories", pk: "id", naturalKey: "code" },
  { table: "travel_visa_engine_application_centers", pk: "id", naturalKey: "code" },
  { table: "travel_visa_engine_rules", pk: "id" },
  {
    table: "travel_visa_engine_rule_documents",
    pk: "id",
    fkMap: { rule_id: "travel_visa_engine_rules" },
  },
  {
    table: "travel_visa_engine_rule_versions",
    pk: "id",
    fkMap: { rule_id: "travel_visa_engine_rules" },
  },
  { table: "travel_visa_engine_workflows", pk: "id" },
  {
    table: "travel_passengers",
    pk: "id",
    fkMap: { customer_id: "customers" },
  },
  {
    table: "travel_visas",
    pk: "id",
    naturalKey: "visa_number",
    fkMap: { customer_id: "customers", passenger_id: "travel_passengers", supplier_id: "travel_suppliers" },
  },
  {
    table: "travel_visa_engine_appointments",
    pk: "id",
    fkMap: { visa_id: "travel_visas", passenger_id: "travel_passengers" },
  },
  {
    table: "travel_visa_engine_status_history",
    pk: "id",
    fkMap: { visa_id: "travel_visas" },
  },
  {
    table: "travel_bookings",
    pk: "id",
    naturalKey: "booking_number",
    fkMap: { customer_id: "customers", passenger_id: "travel_passengers", branch_id: "branches" },
  },
  {
    table: "travel_bus_bookings",
    pk: "id",
    fkMap: { customer_id: "customers", passenger_id: "travel_passengers", supplier_id: "travel_suppliers" },
  },
  {
    table: "travel_hotels",
    pk: "id",
    naturalKey: "booking_ref",
    fkMap: { customer_id: "customers", passenger_id: "travel_passengers", supplier_id: "travel_suppliers" },
  },
  {
    table: "travel_packages",
    pk: "id",
    fkMap: { customer_id: "customers" },
  },
  {
    table: "travel_transports",
    pk: "id",
    fkMap: { customer_id: "customers", passenger_id: "travel_passengers" },
  },
  {
    table: "travel_insurances",
    pk: "id",
    fkMap: { customer_id: "customers", passenger_id: "travel_passengers" },
  },
  {
    table: "travel_ticket_refunds",
    pk: "id",
    fkMap: { booking_id: "travel_bookings", customer_id: "customers" },
  },
  {
    table: "travel_booking_modifications",
    pk: "id",
    fkMap: { booking_id: "travel_bookings", customer_id: "customers" },
  },
  {
    table: "travel_documents",
    pk: "id",
    fkMap: { customer_id: "customers", passenger_id: "travel_passengers", booking_id: "travel_bookings", visa_id: "travel_visas" },
  },
  { table: "travel_attachments", pk: "id" },
  {
    table: "travel_tasks",
    pk: "id",
    naturalKey: "task_code",
    fkMap: { assigned_to_user_id: "users", branch_id: "branches" },
  },
  {
    table: "travel_quotations",
    pk: "id",
    fkMap: { customer_id: "customers" },
  },
  {
    table: "travel_quotation_items",
    pk: "id",
    fkMap: { quotation_id: "travel_quotations" },
  },

  // Tier 4: Invoicing, Commissions, Journal Entries, Vouchers, Expenses
  {
    table: "travel_invoices",
    pk: "id",
    naturalKey: "invoice_number",
    immutableFinancial: true,
    fkMap: { customer_id: "customers", branch_id: "branches", user_id: "users", journal_entry_id: "journal_entries" },
  },
  {
    table: "travel_invoice_items",
    pk: "id",
    immutableFinancial: true,
    fkMap: { invoice_id: "travel_invoices" },
  },
  {
    table: "travel_commissions",
    pk: "id",
    naturalKey: "commission_code",
    fkMap: { customer_id: "customers", supplier_id: "travel_suppliers", agent_user_id: "users" },
  },
  {
    table: "orders",
    pk: "id",
    immutableFinancial: true,
    fkMap: { customer_id: "customers", user_id: "users", safe_id: "safes" },
  },
  {
    table: "order_items",
    pk: "id",
    immutableFinancial: true,
    fkMap: { order_id: "orders", category_id: "categories" },
  },
  {
    table: "returns",
    pk: "id",
    immutableFinancial: true,
    fkMap: { order_id: "orders", user_id: "users" },
  },
  {
    table: "return_items",
    pk: "id",
    immutableFinancial: true,
    fkMap: { return_id: "returns" },
  },
  {
    table: "journal_entries",
    pk: "id",
    naturalKey: "entry_number",
    immutableFinancial: true,
    fkMap: { user_id: "users", cost_center_id: "cost_centers" },
  },
  {
    table: "journal_entry_lines",
    pk: "id",
    immutableFinancial: true,
    fkMap: { journal_entry_id: "journal_entries", account_id: "accounts", cost_center_id: "cost_centers" },
  },
  {
    table: "vouchers",
    pk: "id",
    naturalKey: "voucher_number",
    immutableFinancial: true,
    fkMap: { safe_id: "safes", bank_account_id: "bank_accounts", cost_center_id: "cost_centers" },
  },
  {
    table: "expenses",
    pk: "id",
    immutableFinancial: true,
    fkMap: { user_id: "users", safe_id: "safes", cost_center_id: "cost_centers", bank_account_id: "bank_accounts", account_id: "accounts", branch_id: "branches", employee_id: "hr_employees" },
  },
  {
    table: "safe_transactions",
    pk: "id",
    immutableFinancial: true,
    fkMap: { safe_id: "safes" },
  },
  {
    table: "supplier_payments",
    pk: "id",
    immutableFinancial: true,
    fkMap: { supplier_id: "suppliers" },
  },
  {
    table: "travel_supplier_payments",
    pk: "id",
    immutableFinancial: true,
    fkMap: { supplier_id: "travel_suppliers" },
  },
  {
    table: "hr_attendance",
    pk: "id",
    fkMap: { employee_id: "hr_employees" },
  },
  {
    table: "hr_loans",
    pk: "id",
    fkMap: { employee_id: "hr_employees" },
  },
  {
    table: "hr_leaves",
    pk: "id",
    fkMap: { employee_id: "hr_employees" },
  },
  {
    table: "hr_salaries",
    pk: "id",
    fkMap: { employee_id: "hr_employees" },
  },

  // Tier 5: Complete Full-System Operational Coverage (POS, Inventory, Procurement, Accounting, Travel, Portal)
  { table: "receipt_copy_configs", pk: "id" },
  { table: "department_print_configs", pk: "id", fkMap: { category_id: "categories" } },
  { table: "print_log", pk: "id" },
  { table: "printer_settings", pk: "id" },
  { table: "warehouses", pk: "id", fkMap: { branch_id: "branches" } },
  { table: "warehouse_stocks", pk: "id", fkMap: { warehouse_id: "warehouses", product_id: "products" } },
  { table: "stock_movements", pk: "id", fkMap: { product_id: "products" } },
  { table: "stock_batches", pk: "id", fkMap: { product_id: "products" } },
  { table: "stock_waste_records", pk: "id", textPk: true, fkMap: { product_id: "products", user_id: "users" } },
  { table: "stock_issue_vouchers", pk: "id", textPk: true },
  { table: "stock_return_vouchers", pk: "id", textPk: true },
  { table: "stock_transfers", pk: "id", textPk: true },
  { table: "stocktakes", pk: "id", textPk: true },
  { table: "stock_receipt_vouchers", pk: "id", textPk: true },
  { table: "cash_shifts", pk: "id", fkMap: { user_id: "users", safe_id: "safes" } },
  { table: "restaurant_tables", pk: "id", fkMap: { current_order_id: "orders" } },
  { table: "product_recipes", pk: "id", fkMap: { product_id: "products" } },
  { table: "product_modifiers", pk: "id", fkMap: { product_id: "products" } },
  { table: "audit_logs", pk: "id", fkMap: { user_id: "users" } },
  { table: "hr_tools", pk: "id" },
  { table: "hr_tools_movements", pk: "id", fkMap: { tool_id: "hr_tools", employee_id: "hr_employees" } },
  { table: "hr_entitlements", pk: "id", fkMap: { employee_id: "hr_employees" } },
  { table: "hr_custodies", pk: "id", fkMap: { employee_id: "hr_employees" } },
  { table: "hr_penalties", pk: "id", fkMap: { employee_id: "hr_employees" } },
  { table: "hr_overtime", pk: "id", fkMap: { employee_id: "hr_employees" } },
  { table: "hr_temp_employees", pk: "id" },
  { table: "hr_notes", pk: "id", fkMap: { department_id: "hr_departments" } },
  { table: "meal_deductions", pk: "id", fkMap: { employee_id: "hr_employees", order_id: "orders", cashier_id: "users" } },
  { table: "manual_ledger_entries", pk: "id", immutableFinancial: true },
  { table: "fiscal_periods", pk: "id" },
  { table: "fixed_assets", pk: "id" },
  { table: "asset_depreciations", pk: "id", immutableFinancial: true, fkMap: { fixed_asset_id: "fixed_assets", journal_entry_id: "journal_entries" } },
  { table: "inter_account_transfers", pk: "id", immutableFinancial: true, fkMap: { journal_entry_id: "journal_entries" } },
  { table: "recurring_expenses", pk: "id", fkMap: { safe_id: "safes", bank_account_id: "bank_accounts" } },
  { table: "bank_reconciliations", pk: "id", fkMap: { bank_account_id: "bank_accounts" } },
  { table: "bank_reconciliation_items", pk: "id", fkMap: { reconciliation_id: "bank_reconciliations" } },
  { table: "currency_rates_history", pk: "id", fkMap: { currency_id: "currencies" } },
  { table: "currency_revaluations", pk: "id", immutableFinancial: true, fkMap: { currency_id: "currencies" } },
  { table: "account_currencies", pk: "id", fkMap: { account_id: "accounts", currency_id: "currencies" } },
  { table: "account_safes", pk: "id", fkMap: { account_id: "accounts", safe_id: "safes" } },
  { table: "account_customers", pk: "id", fkMap: { account_id: "accounts", customer_id: "customers" } },
  { table: "procurement_settings", pk: "id" },
  { table: "purchase_requests", pk: "id" },
  { table: "purchase_request_items", pk: "id", fkMap: { pr_id: "purchase_requests", product_id: "products" } },
  { table: "purchase_rfqs", pk: "id", fkMap: { pr_id: "purchase_requests", supplier_id: "suppliers" } },
  { table: "purchase_orders", pk: "id", fkMap: { supplier_id: "suppliers" } },
  { table: "purchase_order_items", pk: "id", fkMap: { purchase_order_id: "purchase_orders" } },
  { table: "goods_receipt_notes", pk: "id", fkMap: { po_id: "purchase_orders", supplier_id: "suppliers" } },
  { table: "goods_receipt_items", pk: "id", fkMap: { grn_id: "goods_receipt_notes", product_id: "products" } },
  { table: "purchase_invoices", pk: "id", immutableFinancial: true, fkMap: { po_id: "purchase_orders", grn_id: "goods_receipt_notes", supplier_id: "suppliers" } },
  { table: "purchase_invoice_items", pk: "id", immutableFinancial: true, fkMap: { invoice_id: "purchase_invoices", product_id: "products" } },
  { table: "purchase_returns", pk: "id", immutableFinancial: true, fkMap: { supplier_id: "suppliers", purchase_order_id: "purchase_orders", invoice_id: "purchase_invoices" } },
  { table: "purchase_return_items", pk: "id", immutableFinancial: true, fkMap: { return_id: "purchase_returns", product_id: "products" } },
  { table: "supplier_contracts", pk: "id", fkMap: { supplier_id: "suppliers" } },
  { table: "supplier_evaluations", pk: "id", fkMap: { supplier_id: "suppliers" } },
  { table: "internal_stock_requests", pk: "id" },
  { table: "internal_stock_request_items", pk: "id", fkMap: { request_id: "internal_stock_requests", product_id: "products" } },
  { table: "travel_partner_offices", pk: "id" },
  { table: "travel_vehicles", pk: "id" },
  { table: "travel_drivers", pk: "id" },
  { table: "travel_contact_logs", pk: "id", fkMap: { customer_id: "customers" } },
  { table: "travel_approvals", pk: "id", fkMap: { requested_by_id: "users", reviewed_by_id: "users" } },
  { table: "travel_service_returns", pk: "id", fkMap: { customer_id: "customers" } },
  { table: "travel_package_itinerary", pk: "id", fkMap: { package_id: "travel_packages" } },
  { table: "travel_procurement_orders", pk: "id", fkMap: { supplier_id: "travel_suppliers" } },
  { table: "travel_procurement_invoices", pk: "id", immutableFinancial: true, fkMap: { po_id: "travel_procurement_orders", supplier_id: "travel_suppliers", journal_entry_id: "journal_entries" } },
  { table: "travel_procurement_items", pk: "id", immutableFinancial: true, fkMap: { procurement_invoice_id: "travel_procurement_invoices" } },
  { table: "travel_notifications", pk: "id" },
  { table: "travel_gds_pnr_history", pk: "id", fkMap: { imported_booking_id: "travel_bookings" } },
  { table: "travel_corporate_accounts", pk: "id" },
  { table: "travel_corporate_employees", pk: "id", fkMap: { corporate_id: "travel_corporate_accounts" } },
  { table: "travel_corporate_requests", pk: "id", fkMap: { corporate_id: "travel_corporate_accounts", employee_id: "travel_corporate_employees", booking_id: "travel_bookings", invoice_id: "travel_invoices" } },
  { table: "travel_b2c_requests", pk: "id" },
  { table: "travel_bsp_periods", pk: "id" },
  { table: "travel_bsp_tickets", pk: "id", fkMap: { period_id: "travel_bsp_periods", matched_booking_id: "travel_bookings" } },
  { table: "travel_bsp_memos", pk: "id", fkMap: { journal_entry_id: "journal_entries" } },
  { table: "travel_notification_logs", pk: "id" },
  { table: "travel_notification_gateways", pk: "id" },
  { table: "travel_atb_print_templates", pk: "id" },
  { table: "travel_ndc_gateways", pk: "id" },
  { table: "travel_ndc_offers", pk: "id" },
  { table: "travel_air_mir_files", pk: "id", fkMap: { journal_entry_id: "journal_entries" } },
  { table: "travel_air_mir_listeners", pk: "id" },
  { table: "travel_hotel_aggregators", pk: "id" },
  { table: "travel_markup_rules", pk: "id" },
  { table: "travel_charter_blocks", pk: "id" },
  { table: "travel_charter_allocations", pk: "id", fkMap: { block_id: "travel_charter_blocks" } },
  { table: "travel_hotel_allotments", pk: "id" },
  { table: "travel_zatca_invoices", pk: "id", immutableFinancial: true, fkMap: { invoice_id: "travel_invoices" } },
  { table: "travel_fx_rates", pk: "id" },
  { table: "travel_fx_revaluations", pk: "id", immutableFinancial: true, fkMap: { journal_entry_id: "journal_entries" } },
  { table: "travel_vcc_cards", pk: "id" },
  { table: "travel_vcc_transactions", pk: "id", fkMap: { vcc_id: "travel_vcc_cards" } },
  { table: "travel_smart_itineraries", pk: "id" },
  { table: "travel_itinerary_days", pk: "id", fkMap: { itinerary_id: "travel_smart_itineraries" } },
  { table: "website_online_bookings", pk: "id" },
  { table: "website_inquiries", pk: "id" },
  { table: "recycle_bin_settings", pk: "id" },
  { table: "system_recycle_bin", pk: "id" },
  { table: "whatsapp_chat_messages", pk: "id" },
  { table: "whatsapp_templates", pk: "id", naturalKey: "template_key" },
  { table: "whatsapp_automation_settings", pk: "id" },
  { table: "travel_whatsapp_automation_config", pk: "id" },
  { table: "travel_4whatsapp_config", pk: "id" },
  { table: "travel_meta_billing_requests", pk: "id", naturalKey: "request_no" },
  { table: "travel_meta_embedded_signup", pk: "id" },
  { table: "system_backup_settings", pk: "id" },
  {
    table: "branch_cash_transfers",
    pk: "id",
    naturalKey: "transfer_number",
    fkMap: {
      from_branch_id: "branches",
      to_branch_id: "branches",
      from_safe_id: "safes",
      to_safe_id: "safes",
      journal_entry_id: "journal_entries",
    },
  },
  {
    table: "branch_inventory_transfers",
    pk: "id",
    naturalKey: "transfer_number",
    fkMap: {
      from_branch_id: "branches",
      to_branch_id: "branches",
      from_warehouse_id: "warehouses",
      to_warehouse_id: "warehouses",
    },
  },
  {
    table: "branch_inventory_transfer_items",
    pk: "id",
    fkMap: { transfer_id: "branch_inventory_transfers", product_id: "products" },
  },
  { table: "esaalat_settings", pk: "id", naturalKey: "user_id", fkMap: { user_id: "users" } },
  { table: "esaalat_connections", pk: "id", naturalKey: "user_id", fkMap: { user_id: "users" } },
  {
    table: "esaalat_accounts",
    pk: "id",
    naturalKey: ["user_id", "esaalat_account_id"],
    fkMap: { user_id: "users" },
  },
  {
    table: "esaalat_transactions",
    pk: "id",
    naturalKey: "external_order_id",
    immutableFinancial: true,
    fkMap: { user_id: "users" },
  },
  {
    table: "esaalat_verification_logs",
    pk: "id",
    fkMap: { user_id: "users", transaction_id: "esaalat_transactions" },
  },
];

export const SYNC_TABLE_MAP = new Map<string, SyncTableConfig>(
  SYNC_TABLES_ORDERED.map((t) => [t.table, t])
);

export const IMMUTABLE_FINANCIAL_TABLES = new Set<string>(
  SYNC_TABLES_ORDERED.filter((t) => t.immutableFinancial).map((t) => t.table)
);

function tableExists(targetDb: any, tableName: string): boolean {
  const row = targetDb
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
    .get(tableName) as { name: string } | undefined;
  return Boolean(row?.name);
}

function getTableColumns(targetDb: any, tableName: string): string[] {
  const rows = targetDb.prepare(`PRAGMA table_info("${tableName}")`).all() as { name: string }[];
  return rows.map((r) => r.name);
}

/**
 * Build SQLite JSON expression safely respecting SQLite's 127-argument limit per function call.
 * Chunks columns in groups of 40 and nests json_set(json_object(...), ...).
 */
function buildSqliteRowJsonExpr(cols: string[], rowPrefix: string): string {
  if (cols.length === 0) return "json_object()";
  const firstChunk = cols.slice(0, 40);
  const argsForFirst = firstChunk
    .map((c) => `'${c.replace(/'/g, "''")}', ${rowPrefix}"${c}"`)
    .join(", ");
  let expr = `json_object(${argsForFirst})`;

  for (let i = 40; i < cols.length; i += 40) {
    const chunk = cols.slice(i, i + 40);
    const setArgs = chunk
      .map((c) => `'$.${c.replace(/'/g, "''")}', ${rowPrefix}"${c}"`)
      .join(", ");
    expr = `json_set(${expr}, ${setArgs})`;
  }
  return expr;
}

export function initHybridCoreTables(targetDb: any, dbDir: string, defaultTenantId = 1): void {
  const mode =
    process.env.OMNIFLY_MODE === "local" || process.env.OMNIFLY_MODE === "cloud"
      ? process.env.OMNIFLY_MODE
      : "cloud";
  const installationId = getOrCreatePersistentInstallationId(dbDir);

  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS cloud_tenants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_code TEXT UNIQUE NOT NULL,
      company_name TEXT NOT NULL,
      package_name TEXT NOT NULL DEFAULT 'enterprise',
      subscription_status TEXT NOT NULL DEFAULT 'active', -- 'active', 'suspended', 'expired', 'trial'
      license_status TEXT NOT NULL DEFAULT 'active', -- 'active', 'suspended', 'expired'
      license_key TEXT UNIQUE,
      license_start_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
      license_expires_at TEXT NOT NULL DEFAULT '2027-12-31',
      max_users INTEGER NOT NULL DEFAULT 25,
      max_devices INTEGER NOT NULL DEFAULT 5,
      allow_local_desktop INTEGER NOT NULL DEFAULT 1,
      offline_grace_hours INTEGER NOT NULL DEFAULT 72,
      grace_days INTEGER NOT NULL DEFAULT 14,
      retention_days_after_expiry INTEGER NOT NULL DEFAULT 30,
      enforce_clock_guard INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS tenant_installations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES cloud_tenants(id) ON DELETE CASCADE,
      installation_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      cloud_account_id TEXT,
      username TEXT,
      device_name TEXT,
      os_info TEXT,
      app_version TEXT DEFAULT '1.1.0',
      db_version TEXT DEFAULT '${HYBRID_DB_VERSION}',
      mode TEXT NOT NULL DEFAULT 'local', -- 'cloud' | 'local'
      status TEXT NOT NULL DEFAULT 'authorized', -- 'authorized' | 'blocked' | 'revoked'
      sync_token_hash TEXT,
      last_successful_sync TEXT,
      last_downloaded_seq INTEGER NOT NULL DEFAULT 0,
      last_uploaded_seq INTEGER NOT NULL DEFAULT 0,
      sync_status TEXT NOT NULL DEFAULT 'Connected',
      license_status TEXT NOT NULL DEFAULT 'active',
      last_seen_at TEXT DEFAULT (datetime('now', 'localtime')),
      registered_at TEXT DEFAULT (datetime('now', 'localtime')),
      UNIQUE(tenant_id, installation_id)
    );

    CREATE TABLE IF NOT EXISTS sync_runtime_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      mode TEXT NOT NULL DEFAULT '${mode}',
      cloud_server_url TEXT DEFAULT '',
      installation_id TEXT NOT NULL,
      device_id TEXT DEFAULT '',
      tenant_id INTEGER NOT NULL DEFAULT ${defaultTenantId},
      tenant_code TEXT DEFAULT 'OMNI-MAIN',
      local_alias_code TEXT DEFAULT 'OMNI-MAIN',
      company_name TEXT DEFAULT '',
      cloud_account_id TEXT DEFAULT '',
      encrypted_sync_token TEXT DEFAULT '',
      encrypted_license_snapshot TEXT DEFAULT '',
      is_bootstrapped INTEGER NOT NULL DEFAULT 0,
      auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
      auto_sync_interval_sec INTEGER NOT NULL DEFAULT 5,
      last_successful_sync TEXT,
      last_downloaded_seq INTEGER NOT NULL DEFAULT 0,
      last_uploaded_seq INTEGER NOT NULL DEFAULT 0,
      sync_status TEXT NOT NULL DEFAULT 'Connected',
      last_error TEXT DEFAULT '',
      db_version TEXT NOT NULL DEFAULT '${HYBRID_DB_VERSION}',
      app_version TEXT NOT NULL DEFAULT '1.1.0',
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS sync_internal_guard (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      suppress INTEGER NOT NULL DEFAULT 0,
      source_env TEXT NOT NULL DEFAULT '${mode}',
      installation_id TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS sync_change_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      sync_op_id TEXT UNIQUE NOT NULL,
      tenant_id INTEGER NOT NULL DEFAULT ${defaultTenantId},
      table_name TEXT NOT NULL,
      record_id TEXT NOT NULL,
      sync_uuid TEXT NOT NULL,
      operation TEXT NOT NULL, -- 'INSERT' | 'UPDATE' | 'DELETE'
      record_version INTEGER NOT NULL DEFAULT 1,
      payload_json TEXT NOT NULL,
      previous_json TEXT,
      fk_uuids_json TEXT,
      source_env TEXT NOT NULL DEFAULT '${mode}',
      installation_id TEXT DEFAULT '',
      synced INTEGER NOT NULL DEFAULT 0,
      sync_attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_sync_changelog_tenant_seq ON sync_change_log(tenant_id, seq);
    CREATE INDEX IF NOT EXISTS idx_sync_changelog_pending ON sync_change_log(synced, seq);
    CREATE INDEX IF NOT EXISTS idx_sync_changelog_synced_env ON sync_change_log(synced, source_env, seq);
    CREATE INDEX IF NOT EXISTS idx_sync_changelog_uuid ON sync_change_log(table_name, sync_uuid);

    CREATE TABLE IF NOT EXISTS sync_applied_ops (
      sync_op_id TEXT PRIMARY KEY,
      tenant_id INTEGER NOT NULL DEFAULT ${defaultTenantId},
      table_name TEXT NOT NULL,
      sync_uuid TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_sync_applied_ops_time ON sync_applied_ops(applied_at);

    CREATE TABLE IF NOT EXISTS sync_conflicts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL DEFAULT ${defaultTenantId},
      table_name TEXT NOT NULL,
      record_id TEXT,
      sync_uuid TEXT NOT NULL,
      conflict_reason TEXT DEFAULT 'concurrent_edit',
      local_version INTEGER DEFAULT 1,
      cloud_version INTEGER DEFAULT 1,
      local_payload_json TEXT NOT NULL,
      cloud_payload_json TEXT NOT NULL,
      base_payload_json TEXT,
      conflict_fields_json TEXT NOT NULL,
      auto_merged_fields_json TEXT,
      status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'resolved_cloud' | 'resolved_local' | 'resolved_merged'
      resolution_note TEXT,
      resolved_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      resolved_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sync_conflicts_tenant_status ON sync_conflicts(tenant_id, status);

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

    CREATE TABLE IF NOT EXISTS sync_file_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL DEFAULT ${defaultTenantId},
      file_uuid TEXT UNIQUE NOT NULL,
      relative_path TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      checksum_sha256 TEXT,
      file_size INTEGER DEFAULT 0,
      direction TEXT NOT NULL DEFAULT 'upload', -- 'upload' | 'download'
      status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'synced' | 'failed'
      error_message TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL DEFAULT ${defaultTenantId},
      installation_id TEXT DEFAULT '',
      direction TEXT NOT NULL, -- 'push' | 'pull' | 'bidirectional' | 'bootstrap' | 'conflict'
      status TEXT NOT NULL, -- 'success' | 'partial' | 'conflict' | 'failed' | 'blocked'
      downloaded_count INTEGER NOT NULL DEFAULT 0,
      uploaded_count INTEGER NOT NULL DEFAULT 0,
      files_synced INTEGER NOT NULL DEFAULT 0,
      conflicts_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_sync_logs_created ON sync_logs(created_at);
  `);

  // Ensure safe migration for local_alias_code on existing DBs
  if (tableExists(targetDb, "sync_runtime_config")) {
    const rtCols = getTableColumns(targetDb, "sync_runtime_config");
    if (!rtCols.includes("local_alias_code")) {
      try {
        targetDb.exec("ALTER TABLE sync_runtime_config ADD COLUMN local_alias_code TEXT DEFAULT 'OMNI-MAIN'");
      } catch {}
    }
  }

  // Ensure singleton guard & runtime config
  const existingCfg = targetDb
    .prepare("SELECT * FROM sync_runtime_config WHERE id = 1")
    .get() as any;

  let resolvedEffectiveMode: "local" | "cloud" = mode;
  if (existingCfg) {
    resolvedEffectiveMode =
      process.env.OMNIFLY_MODE === "local" || process.env.OMNIFLY_MODE === "cloud"
        ? process.env.OMNIFLY_MODE
        : existingCfg.mode === "local"
        ? "local"
        : "cloud";
  }

  targetDb
    .prepare(
      `INSERT OR IGNORE INTO sync_internal_guard (id, suppress, source_env, installation_id) VALUES (1, 0, ?, ?)`
    )
    .run(resolvedEffectiveMode, installationId);

  targetDb
    .prepare(
      `UPDATE sync_internal_guard SET suppress = 0, source_env = ?, installation_id = ? WHERE id = 1`
    )
    .run(resolvedEffectiveMode, installationId);

  if (!existingCfg) {
    targetDb
      .prepare(
        `INSERT INTO sync_runtime_config (
          id, mode, cloud_server_url, installation_id, tenant_id, tenant_code, local_alias_code, db_version, is_bootstrapped
        ) VALUES (1, ?, ?, ?, ?, 'OMNI-MAIN', 'OMNI-MAIN', ?, ?)`
      )
      .run(
        resolvedEffectiveMode,
        process.env.OMNIFLY_CLOUD_URL || "",
        installationId,
        defaultTenantId,
        HYBRID_DB_VERSION,
        resolvedEffectiveMode === "cloud" ? 1 : 0
      );
  } else {
    const effectiveCloudUrl =
      process.env.OMNIFLY_CLOUD_URL !== undefined && process.env.OMNIFLY_CLOUD_URL !== ""
        ? process.env.OMNIFLY_CLOUD_URL
        : existingCfg.cloud_server_url;
    const isTrulyBound = Boolean(
      existingCfg.is_bootstrapped &&
        (existingCfg.encrypted_sync_token || existingCfg.cloud_account_id || existingCfg.encrypted_license_snapshot)
    );
    const nextBootstrapped = resolvedEffectiveMode === "local" && !isTrulyBound ? 0 : (existingCfg.is_bootstrapped ?? 0);
    const nextIntervalSec =
      Number(existingCfg.auto_sync_interval_sec || 30) === 30 ? 5 : Number(existingCfg.auto_sync_interval_sec || 5);
    const nextLocalAlias = String(existingCfg.local_alias_code || "").trim() || "OMNI-MAIN";
    targetDb
      .prepare(
        `UPDATE sync_runtime_config
         SET mode = ?, cloud_server_url = ?, installation_id = ?, local_alias_code = ?, db_version = ?, is_bootstrapped = ?, auto_sync_interval_sec = ?
         WHERE id = 1`
      )
      .run(
        resolvedEffectiveMode,
        effectiveCloudUrl || "",
        installationId,
        nextLocalAlias,
        HYBRID_DB_VERSION,
        nextBootstrapped,
        nextIntervalSec
      );
  }

  if (tableExists(targetDb, "cloud_tenants")) {
    const tenantCols = getTableColumns(targetDb, "cloud_tenants");
    if (!tenantCols.includes("grace_days")) {
      try { targetDb.exec("ALTER TABLE cloud_tenants ADD COLUMN grace_days INTEGER NOT NULL DEFAULT 14"); } catch {}
    }
    if (!tenantCols.includes("retention_days_after_expiry")) {
      try { targetDb.exec("ALTER TABLE cloud_tenants ADD COLUMN retention_days_after_expiry INTEGER NOT NULL DEFAULT 30"); } catch {}
    }
  }

  // Ensure cloud-originating mutations never show up as "unsynced local offline changes"
  try {
    if (resolvedEffectiveMode === "cloud") {
      targetDb.exec("UPDATE sync_change_log SET synced = 1 WHERE synced = 0 AND (source_env = 'cloud' OR source_env IS NULL)");
    }
  } catch {}

  // Ensure users & user_tokens tables in master/tenant DB also carry tenant_id
  if (tableExists(targetDb, "users")) {
    const userCols = getTableColumns(targetDb, "users");
    if (!userCols.includes("tenant_id")) {
      try {
        targetDb.exec(`ALTER TABLE users ADD COLUMN tenant_id INTEGER NOT NULL DEFAULT ${defaultTenantId}`);
      } catch {}
    }
  }
  if (tableExists(targetDb, "user_tokens")) {
    const tokenCols = getTableColumns(targetDb, "user_tokens");
    if (!tokenCols.includes("tenant_id")) {
      try {
        targetDb.exec(`ALTER TABLE user_tokens ADD COLUMN tenant_id INTEGER NOT NULL DEFAULT ${defaultTenantId}`);
      } catch {}
    }
  }

  // Seed default Tenant #1 from existing active license or company setting if cloud_tenants is empty
  try {
    const tCount = (targetDb.prepare("SELECT COUNT(*) as c FROM cloud_tenants").get() as any)?.c || 0;
    if (tCount === 0) {
      let companyName = "المؤسسة الرئيسية - OmniFly Pro";
      let expiresAt = "2027-12-31";
      let licStatus = "active";
      let maxDevices = 50;
      let licKey = `TENANT-MAIN-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

      if (tableExists(targetDb, "settings")) {
        const sRow = targetDb.prepare("SELECT value FROM settings WHERE key='businessName'").get() as any;
        if (sRow?.value) companyName = String(sRow.value);
      }
      if (tableExists(targetDb, "licenses")) {
        const lRow = targetDb.prepare("SELECT * FROM licenses WHERE active=1 ORDER BY id DESC LIMIT 1").get() as any;
        if (lRow) {
          companyName = lRow.client_name || companyName;
          expiresAt = lRow.expires_at || expiresAt;
          licStatus = lRow.status || (lRow.active === 0 ? "suspended" : "active");
          maxDevices = Math.max(5, Number(lRow.devices_limit) || 50);
          licKey = lRow.license_key || licKey;
        }
      }

      targetDb
        .prepare(
          `INSERT INTO cloud_tenants (
            id, tenant_code, company_name, package_name, subscription_status, license_status,
            license_key, license_start_date, license_expires_at, max_users, max_devices, allow_local_desktop, offline_grace_hours, notes
          ) VALUES (?, 'OMNI-MAIN', ?, 'enterprise', ?, ?, ?, date('now', 'localtime'), ?, 100, ?, 1, 72, 'المؤسسة الرئيسية الافتراضية')`
        )
        .run(defaultTenantId, companyName, licStatus, licStatus, licKey, expiresAt, maxDevices);
    }
  } catch (err) {
    console.warn("[HybridSync] Tenant seed note:", (err as any)?.message);
  }
}

export function setSyncGuardMode(targetDb: any, mode: "local" | "cloud", installationId?: string): void {
  try {
    if (installationId) {
      targetDb
        .prepare("UPDATE sync_internal_guard SET source_env = ?, installation_id = ? WHERE id = 1")
        .run(mode, installationId);
    } else {
      targetDb
        .prepare("UPDATE sync_internal_guard SET source_env = ? WHERE id = 1")
        .run(mode);
    }
  } catch {}
}

/**
 * Ensures sync metadata columns (tenant_id, sync_uuid, record_version, sync_updated_at),
 * backfills existing rows, and installs AFTER INSERT/UPDATE/DELETE change-tracking triggers.
 */
export function ensureSyncMetadataAndTriggers(
  targetDb: any,
  defaultTenantId = 1,
  recreateTriggers = true
): void {
  // Pre-load existing tables & trigger names in two fast queries instead of hundreds of per-table lookups
  const existingTablesSet = new Set<string>(
    (
      targetDb
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all() as { name: string }[]
    ).map((r) => r.name)
  );
  const existingTriggersSet = new Set<string>(
    (
      targetDb
        .prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_sync_%'")
        .all() as { name: string }[]
    ).map((r) => r.name)
  );

  const existingIndexesSet = new Set<string>(
    (
      targetDb
        .prepare("SELECT name FROM sqlite_master WHERE type='index'")
        .all() as { name: string }[]
    ).map((r) => r.name)
  );

  // Check if a cached trigger signature matches the current version + table count
  let triggersUpToDate = false;
  const triggerSigKey = "__hybrid_sync_trigger_sig";
  const expectedSigBase = `${HYBRID_DB_VERSION}:${SYNC_TABLES_ORDERED.length}:${defaultTenantId}`;
  if (recreateTriggers && existingTablesSet.has("settings")) {
    try {
      const savedSig = (
        targetDb.prepare("SELECT value FROM settings WHERE key = ?").get(triggerSigKey) as { value?: string } | undefined
      )?.value;
      if (savedSig === expectedSigBase) {
        let allTriggersPresent = true;
        for (const cfg of SYNC_TABLES_ORDERED) {
          if (!existingTablesSet.has(cfg.table)) continue;
          if (
            !existingTriggersSet.has(`trg_sync_ins_${cfg.table}`) ||
            !existingTriggersSet.has(`trg_sync_upd_${cfg.table}`) ||
            !existingTriggersSet.has(`trg_sync_del_${cfg.table}`)
          ) {
            allTriggersPresent = false;
            break;
          }
        }
        triggersUpToDate = allTriggersPresent;
      }
    } catch {}
  }

  const applySyncMetadata = () => {
    // Temporarily suppress triggers while backfilling columns & UUIDs
    try {
      targetDb.prepare("UPDATE sync_internal_guard SET suppress = 1 WHERE id = 1").run();
    } catch {}

    let anyTableAltered = false;
    let allTriggersBuilt = true;
    const pendingTriggerSqls: string[] = [];

    try {
    for (const cfg of SYNC_TABLES_ORDERED) {
      const tName = cfg.table;
      if (!existingTablesSet.has(tName)) continue;

      let cols = getTableColumns(targetDb, tName);
      let altered = false;

      if (!cols.includes("tenant_id")) {
        try {
          targetDb.exec(`ALTER TABLE "${tName}" ADD COLUMN tenant_id INTEGER NOT NULL DEFAULT ${defaultTenantId}`);
          altered = true;
        } catch {}
      }
      if (!cols.includes("sync_uuid")) {
        try {
          targetDb.exec(`ALTER TABLE "${tName}" ADD COLUMN sync_uuid TEXT`);
          altered = true;
        } catch {}
      }
      if (!cols.includes("record_version")) {
        try {
          targetDb.exec(`ALTER TABLE "${tName}" ADD COLUMN record_version INTEGER NOT NULL DEFAULT 1`);
          altered = true;
        } catch {}
      }
      if (!cols.includes("sync_updated_at")) {
        try {
          targetDb.exec(`ALTER TABLE "${tName}" ADD COLUMN sync_updated_at TEXT`);
          altered = true;
        } catch {}
      }

      if (altered) {
        anyTableAltered = true;
        cols = getTableColumns(targetDb, tName);
      }

      // Index on sync_uuid & tenant_id per table for O(1) sync lookups (only create if missing or table altered)
      const syncUuidIdx = `idx_${tName}_sync_uuid`;
      const tenantIdIdx = `idx_${tName}_tenant_id`;
      if (altered || !existingIndexesSet.has(syncUuidIdx) || !existingIndexesSet.has(tenantIdIdx)) {
        try {
          if (altered || !existingIndexesSet.has(syncUuidIdx)) {
            if (altered) targetDb.exec(`DROP INDEX IF EXISTS "${syncUuidIdx}"`);
            targetDb.exec(`CREATE INDEX IF NOT EXISTS "${syncUuidIdx}" ON "${tName}"(sync_uuid)`);
          }
          if (altered || !existingIndexesSet.has(tenantIdIdx)) {
            if (altered) targetDb.exec(`DROP INDEX IF EXISTS "${tenantIdIdx}"`);
            targetDb.exec(`CREATE INDEX IF NOT EXISTS "${tenantIdIdx}" ON "${tName}"(tenant_id)`);
          }
        } catch (idxErr) {
          try {
            targetDb.exec(`DROP INDEX IF EXISTS "${syncUuidIdx}"`);
            targetDb.exec(`DROP INDEX IF EXISTS "${tenantIdIdx}"`);
          } catch {}
        }
      }

      // Fast existence check before backfilling rows missing sync_uuid
      try {
        const missing = targetDb
          .prepare(`SELECT 1 as found FROM "${tName}" WHERE sync_uuid IS NULL OR sync_uuid = '' LIMIT 1`)
          .get() as { found?: number } | undefined;
        if (missing?.found) {
          targetDb
            .prepare(
              `UPDATE "${tName}"
               SET sync_uuid = lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6))),
                   tenant_id = COALESCE(NULLIF(tenant_id, 0), ?),
                   record_version = COALESCE(record_version, 1),
                   sync_updated_at = COALESCE(sync_updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
               WHERE sync_uuid IS NULL OR sync_uuid = ''`
            )
            .run(defaultTenantId);
        }
      } catch {}

      const needsThisTableTriggers =
        recreateTriggers &&
        (altered ||
          !triggersUpToDate ||
          !existingTriggersSet.has(`trg_sync_ins_${tName}`) ||
          !existingTriggersSet.has(`trg_sync_upd_${tName}`) ||
          !existingTriggersSet.has(`trg_sync_del_${tName}`));

      if (needsThisTableTriggers) {
        const pkExpr = cols.includes(cfg.pk)
          ? `CAST("${cfg.pk}" AS TEXT)`
          : cols.includes("id")
          ? "CAST(id AS TEXT)"
          : cols.includes("key")
          ? "CAST(\"key\" AS TEXT)"
          : cols.includes("role")
          ? "CAST(\"role\" AS TEXT)"
          : "CAST(rowid AS TEXT)";

        const oldPkExpr = cols.includes(cfg.pk)
          ? `CAST(OLD."${cfg.pk}" AS TEXT)`
          : cols.includes("id")
          ? "CAST(OLD.id AS TEXT)"
          : cols.includes("key")
          ? "CAST(OLD.\"key\" AS TEXT)"
          : cols.includes("role")
          ? "CAST(OLD.\"role\" AS TEXT)"
          : "CAST(OLD.rowid AS TEXT)";

        const newJsonExpr = buildSqliteRowJsonExpr(cols, "t.");
        const oldJsonExpr = buildSqliteRowJsonExpr(cols, "OLD.");

        if (existingTriggersSet.has(`trg_sync_ins_${tName}`)) {
          pendingTriggerSqls.push(`DROP TRIGGER IF EXISTS "trg_sync_ins_${tName}";`);
        }
        if (existingTriggersSet.has(`trg_sync_upd_${tName}`)) {
          pendingTriggerSqls.push(`DROP TRIGGER IF EXISTS "trg_sync_upd_${tName}";`);
        }
        if (existingTriggersSet.has(`trg_sync_del_${tName}`)) {
          pendingTriggerSqls.push(`DROP TRIGGER IF EXISTS "trg_sync_del_${tName}";`);
        }

        pendingTriggerSqls.push(`
          CREATE TRIGGER "trg_sync_ins_${tName}" AFTER INSERT ON "${tName}"
          WHEN COALESCE((SELECT suppress FROM sync_internal_guard WHERE id = 1), 0) = 0
          BEGIN
            UPDATE "${tName}"
            SET sync_uuid = COALESCE(NULLIF(sync_uuid, ''), lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6)))),
                tenant_id = COALESCE(NULLIF(tenant_id, 0), COALESCE((SELECT tenant_id FROM sync_runtime_config WHERE id = 1), ${defaultTenantId})),
                record_version = COALESCE(record_version, 1),
                sync_updated_at = COALESCE(sync_updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            WHERE rowid = NEW.rowid;

            INSERT INTO sync_change_log (
              sync_op_id, tenant_id, table_name, record_id, sync_uuid, operation, record_version,
              payload_json, source_env, installation_id, synced
            )
            SELECT
              lower(hex(randomblob(16))),
              COALESCE(t.tenant_id, ${defaultTenantId}),
              '${tName}',
              ${pkExpr.replace(/^CAST\(/, "CAST(t.")},
              t.sync_uuid,
              'INSERT',
              COALESCE(t.record_version, 1),
              ${newJsonExpr},
              COALESCE((SELECT source_env FROM sync_internal_guard WHERE id = 1), 'local'),
              COALESCE((SELECT installation_id FROM sync_internal_guard WHERE id = 1), ''),
              CASE WHEN COALESCE((SELECT source_env FROM sync_internal_guard WHERE id = 1), 'local') = 'cloud' THEN 1 ELSE 0 END
            FROM "${tName}" t
            WHERE t.rowid = NEW.rowid;
          END;
        `);

        pendingTriggerSqls.push(`
          CREATE TRIGGER "trg_sync_upd_${tName}" AFTER UPDATE ON "${tName}"
          WHEN COALESCE((SELECT suppress FROM sync_internal_guard WHERE id = 1), 0) = 0
          BEGIN
            UPDATE "${tName}"
            SET sync_uuid = COALESCE(NULLIF(sync_uuid, ''), lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6)))),
                record_version = COALESCE(OLD.record_version, 1) + 1,
                sync_updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE rowid = NEW.rowid;

            INSERT INTO sync_change_log (
              sync_op_id, tenant_id, table_name, record_id, sync_uuid, operation, record_version,
              payload_json, previous_json, source_env, installation_id, synced
            )
            SELECT
              lower(hex(randomblob(16))),
              COALESCE(t.tenant_id, ${defaultTenantId}),
              '${tName}',
              ${pkExpr.replace(/^CAST\(/, "CAST(t.")},
              t.sync_uuid,
              'UPDATE',
              COALESCE(OLD.record_version, 1) + 1,
              ${newJsonExpr},
              ${oldJsonExpr},
              COALESCE((SELECT source_env FROM sync_internal_guard WHERE id = 1), 'local'),
              COALESCE((SELECT installation_id FROM sync_internal_guard WHERE id = 1), ''),
              CASE WHEN COALESCE((SELECT source_env FROM sync_internal_guard WHERE id = 1), 'local') = 'cloud' THEN 1 ELSE 0 END
            FROM "${tName}" t
            WHERE t.rowid = NEW.rowid;
          END;
        `);

        pendingTriggerSqls.push(`
          CREATE TRIGGER "trg_sync_del_${tName}" AFTER DELETE ON "${tName}"
          WHEN COALESCE((SELECT suppress FROM sync_internal_guard WHERE id = 1), 0) = 0
          BEGIN
            INSERT INTO sync_change_log (
              sync_op_id, tenant_id, table_name, record_id, sync_uuid, operation, record_version,
              payload_json, previous_json, source_env, installation_id, synced
            )
            VALUES (
              lower(hex(randomblob(16))),
              COALESCE(OLD.tenant_id, ${defaultTenantId}),
              '${tName}',
              ${oldPkExpr},
              COALESCE(NULLIF(OLD.sync_uuid, ''), '${tName}:' || ${oldPkExpr}),
              'DELETE',
              COALESCE(OLD.record_version, 1) + 1,
              json_object('deleted', 1),
              ${oldJsonExpr},
              COALESCE((SELECT source_env FROM sync_internal_guard WHERE id = 1), 'local'),
              COALESCE((SELECT installation_id FROM sync_internal_guard WHERE id = 1), ''),
              CASE WHEN COALESCE((SELECT source_env FROM sync_internal_guard WHERE id = 1), 'local') = 'cloud' THEN 1 ELSE 0 END
            );
          END;
        `);
      } else if (!recreateTriggers) {
        allTriggersBuilt = false;
      }
    }

    if (pendingTriggerSqls.length > 0) {
      targetDb.exec(pendingTriggerSqls.join("\n"));
    }

    if (recreateTriggers && allTriggersBuilt && (!triggersUpToDate || anyTableAltered) && existingTablesSet.has("settings")) {
      try {
        targetDb
          .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
          .run(triggerSigKey, expectedSigBase);
      } catch {}
    }
    } finally {
      try {
        targetDb.prepare("UPDATE sync_internal_guard SET suppress = 0 WHERE id = 1").run();
      } catch {}
    }
  };

  if (typeof targetDb.transaction === "function") {
    targetDb.transaction(applySyncMetadata)();
  } else {
    applySyncMetadata();
  }
}
