import { db } from "./sqlite";
import {
  getActiveCurrencies,
  getConversionMultiplier,
  getCurrencyDecimals,
  normalizeCurrencyName,
  STANDARD_CURRENCIES_META,
} from "./currency-converter";
import {
  getAuthorizedBranchIds,
  isBranchManagerUser,
  isSuperAdminUser,
  normalizeRole,
} from "./branch-access";

function safeExec(targetDb: any, sql: string) {
  try {
    targetDb.exec(sql);
  } catch {}
}

function safeAddColumn(targetDb: any, table: string, col: string, def: string) {
  safeExec(targetDb, `ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

export const SERVICE_CATEGORY_KEYS = [
  "rides",
  "flight",
  "hotel",
  "packages",
  "visas",
  "bus",
  "insurance",
] as const;

export type ServiceCategoryKey = (typeof SERVICE_CATEGORY_KEYS)[number];

export interface BranchCapabilities {
  can_manage_offers: boolean;
  can_manage_prices: boolean;
  can_manage_services: boolean;
  can_manage_content: boolean;
  can_manage_bookings: boolean;
  can_manage_inquiries: boolean;
  can_manage_payments: boolean;
  can_transfer_bookings: boolean;
}

const COUNTRY_DEFAULT_FLAGS: Array<{ match: RegExp; code: string; flag: string; currency: string; timezone: string }> = [
  { match: /السعودية|saudi|ksa|الرياض|جدة|الدمام|مكة|المدينة/i, code: "SA", flag: "🇸🇦", currency: "SAR", timezone: "Asia/Riyadh" },
  { match: /الأردن|الاردن|jordan|عمان|إربد|العقبة/i, code: "JO", flag: "🇯🇴", currency: "JOD", timezone: "Asia/Amman" },
  { match: /اليمن|yemen|عدن|صنعاء|تعز|المكلا|حضرموت/i, code: "YE", flag: "🇾🇪", currency: "YER", timezone: "Asia/Aden" },
  { match: /الإمارات|الامارات|uae|دبي|أبوظبي|الشارقة/i, code: "AE", flag: "🇦🇪", currency: "AED", timezone: "Asia/Dubai" },
  { match: /مصر|egypt|القاهرة|الأسكندرية/i, code: "EG", flag: "🇪🇬", currency: "EGP", timezone: "Africa/Cairo" },
  { match: /الكويت|kuwait/i, code: "KW", flag: "🇰🇼", currency: "KWD", timezone: "Asia/Kuwait" },
  { match: /قطر|qatar|الدوحة/i, code: "QA", flag: "🇶🇦", currency: "QAR", timezone: "Asia/Qatar" },
  { match: /عمان|oman|مسقط/i, code: "OM", flag: "🇴🇲", currency: "OMR", timezone: "Asia/Muscat" },
  { match: /البحرين|bahrain|المنامة/i, code: "BH", flag: "🇧🇭", currency: "BHD", timezone: "Asia/Bahrain" },
  { match: /تركيا|turkey|اسطنبول/i, code: "TR", flag: "🇹🇷", currency: "TRY", timezone: "Europe/Istanbul" },
];

export function inferBranchCountryMeta(branchRow: any): {
  country_code: string;
  country_flag: string;
  currency_code: string;
  timezone: string;
} {
  const text = `${branchRow?.country || ""} ${branchRow?.city || ""} ${branchRow?.name || ""}`;
  for (const item of COUNTRY_DEFAULT_FLAGS) {
    if (item.match.test(text)) {
      return {
        country_code: branchRow?.country_code || item.code,
        country_flag: branchRow?.country_flag || item.flag,
        currency_code: normalizeCurrencyName(branchRow?.base_currency || item.currency),
        timezone: branchRow?.timezone || item.timezone,
      };
    }
  }
  return {
    country_code: branchRow?.country_code || "SA",
    country_flag: branchRow?.country_flag || "🌐",
    currency_code: normalizeCurrencyName(branchRow?.base_currency || "SAR"),
    timezone: branchRow?.timezone || "Asia/Riyadh",
  };
}

/**
 * Non-destructive, idempotent schema migrations for the Multi-Branch Unified Website system.
 * Automatically invoked for masterDb and every tenant DB via runMultiBranchMigrations().
 */
export function runWebsiteBranchMigrations(targetDb: any) {
  if (!targetDb) return;

  // 1. Expand branches table with non-destructive website policy columns
  const branchWebCols: Array<[string, string]> = [
    ["country_code", "TEXT"],
    ["country_flag", "TEXT"],
    ["timezone", "TEXT DEFAULT 'Asia/Riyadh'"],
    ["working_hours", "TEXT DEFAULT '09:00 ص - 10:00 م'"],
    ["whatsapp", "TEXT"],
    ["branch_group", "TEXT DEFAULT 'default'"],
    ["website_enabled", "INTEGER DEFAULT 1"],
    ["website_is_default", "INTEGER DEFAULT 0"],
    ["website_sort_order", "INTEGER DEFAULT 0"],
    ["allow_price_override", "INTEGER DEFAULT 1"],
    ["allow_service_customization", "INTEGER DEFAULT 1"],
    ["allow_local_content", "INTEGER DEFAULT 1"],
    ["allow_local_offers", "INTEGER DEFAULT 1"],
    ["content_approval_required", "INTEGER DEFAULT 0"],
    ["website_tax_rate", "REAL DEFAULT 0"],
    ["website_service_fee", "REAL DEFAULT 0"],
    ["website_service_fee_type", "TEXT DEFAULT 'fixed'"],
    ["website_policy_json", "TEXT DEFAULT '{}'"],
  ];
  for (const [col, def] of branchWebCols) {
    safeAddColumn(targetDb, "branches", col, def);
  }

  try {
    // Ensure at least one default website branch exists without overwriting customized branch data
    const defaultCount = (
      targetDb.prepare("SELECT COUNT(*) as c FROM branches WHERE website_is_default = 1 AND active = 1").get() as any
    )?.c || 0;
    if (defaultCount === 0) {
      const b1 = targetDb.prepare("SELECT id FROM branches WHERE id = 1").get() as any;
      if (b1?.id) {
        targetDb.prepare("UPDATE branches SET website_is_default = 1, website_enabled = 1 WHERE id = 1").run();
      } else {
        targetDb
          .prepare("UPDATE branches SET website_is_default = 1 WHERE id = (SELECT id FROM branches WHERE active = 1 ORDER BY id ASC LIMIT 1)")
          .run();
      }
    }

    // Backfill country_code / country_flag only when NULL/empty
    const rows = targetDb.prepare("SELECT id, name, city, country, country_code, country_flag, base_currency, timezone, phone, whatsapp FROM branches").all() as any[];
    for (const r of rows) {
      const inferred = inferBranchCountryMeta(r);
      targetDb
        .prepare(
          `UPDATE branches SET
            country_code = COALESCE(NULLIF(TRIM(country_code), ''), ?),
            country_flag = COALESCE(NULLIF(TRIM(country_flag), ''), ?),
            timezone = COALESCE(NULLIF(TRIM(timezone), ''), ?),
            whatsapp = COALESCE(NULLIF(TRIM(whatsapp), ''), phone),
            website_enabled = COALESCE(website_enabled, 1)
          WHERE id = ?`
        )
        .run(inferred.country_code, inferred.country_flag, inferred.timezone, r.id);
    }
  } catch {}

  // 2. Branch-level Website Configurations (independent contacts, hours, currency, taxes, payment methods, hero overrides)
  safeExec(
    targetDb,
    `
    CREATE TABLE IF NOT EXISTS website_branch_configs (
      branch_id INTEGER PRIMARY KEY REFERENCES branches(id) ON DELETE CASCADE,
      site_subtitle TEXT,
      tagline TEXT,
      phone TEXT,
      secondary_phone TEXT,
      whatsapp TEXT,
      team_notification_phone TEXT,
      email TEXT,
      address TEXT,
      working_hours TEXT DEFAULT '09:00 ص - 10:00 م',
      hero_title TEXT,
      hero_subtitle TEXT,
      hero_image_url TEXT,
      currency_code TEXT,
      tax_rate REAL DEFAULT 0,
      tax_enabled INTEGER DEFAULT 0,
      service_fee REAL DEFAULT 0,
      service_fee_type TEXT DEFAULT 'fixed',
      flight_markup_val REAL,
      hotel_markup_val REAL,
      package_markup_val REAL,
      promo_code TEXT,
      promo_discount_percent REAL DEFAULT 0,
      promo_min_passengers INTEGER DEFAULT 1,
      promo_required_service TEXT DEFAULT 'all',
      payment_card_enabled INTEGER DEFAULT 1,
      payment_bank_enabled INTEGER DEFAULT 1,
      payment_cash_enabled INTEGER DEFAULT 1,
      payment_esaalat_enabled INTEGER DEFAULT 1,
      bank_name TEXT,
      bank_iban TEXT,
      bank_account_name TEXT,
      enabled_services_json TEXT DEFAULT '{}',
      custom_overrides_json TEXT DEFAULT '{}',
      status TEXT DEFAULT 'active',
      updated_by INTEGER,
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS website_contents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content_type TEXT NOT NULL DEFAULT 'announcement',
      scope_type TEXT NOT NULL DEFAULT 'global',
      branch_id INTEGER REFERENCES branches(id),
      branch_group TEXT,
      slug TEXT,
      title TEXT NOT NULL,
      subtitle TEXT,
      body TEXT,
      badge TEXT,
      image_url TEXT,
      link_url TEXT,
      locale TEXT DEFAULT 'ar',
      status TEXT NOT NULL DEFAULT 'published',
      publish_at TEXT,
      unpublish_at TEXT,
      sort_order INTEGER DEFAULT 0,
      is_locked_by_hq INTEGER DEFAULT 0,
      is_mandatory INTEGER DEFAULT 0,
      review_notes TEXT,
      created_by INTEGER,
      created_by_name TEXT,
      reviewed_by INTEGER,
      reviewed_by_name TEXT,
      reviewed_at TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS website_branch_service_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_source TEXT NOT NULL,
      service_ref_id TEXT NOT NULL,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      is_enabled INTEGER DEFAULT 1,
      custom_title TEXT,
      custom_subtitle TEXT,
      custom_price REAL,
      currency_code TEXT,
      tax_rate REAL,
      service_fee REAL DEFAULT 0,
      discount_percent REAL DEFAULT 0,
      notes TEXT,
      updated_by INTEGER,
      updated_at TEXT DEFAULT (datetime('now', 'localtime')),
      UNIQUE(service_source, service_ref_id, branch_id)
    );

    CREATE TABLE IF NOT EXISTS website_central_service_policies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_source TEXT NOT NULL,
      service_ref_id TEXT NOT NULL,
      title TEXT,
      is_mandatory INTEGER DEFAULT 0,
      allow_branch_override INTEGER DEFAULT 1,
      scope_type TEXT DEFAULT 'global',
      branch_group TEXT,
      allowed_branch_ids_json TEXT,
      base_price REAL,
      base_currency TEXT DEFAULT 'SAR',
      is_active INTEGER DEFAULT 1,
      updated_by INTEGER,
      updated_at TEXT DEFAULT (datetime('now', 'localtime')),
      UNIQUE(service_source, service_ref_id)
    );

    CREATE TABLE IF NOT EXISTS website_branch_user_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      can_manage_offers INTEGER DEFAULT 1,
      can_manage_prices INTEGER DEFAULT 1,
      can_manage_services INTEGER DEFAULT 1,
      can_manage_content INTEGER DEFAULT 1,
      can_manage_bookings INTEGER DEFAULT 1,
      can_manage_inquiries INTEGER DEFAULT 1,
      can_manage_payments INTEGER DEFAULT 1,
      can_transfer_bookings INTEGER DEFAULT 0,
      updated_by INTEGER,
      updated_at TEXT DEFAULT (datetime('now', 'localtime')),
      UNIQUE(user_id, branch_id)
    );

    CREATE TABLE IF NOT EXISTS website_transaction_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      entity_ref TEXT,
      from_branch_id INTEGER,
      to_branch_id INTEGER NOT NULL,
      from_branch_name TEXT,
      to_branch_name TEXT,
      reason TEXT NOT NULL,
      transferred_by INTEGER,
      transferred_by_name TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );
    `
  );

  // 3. Extend existing website CMS & booking tables cleanly
  const customServiceCols: Array<[string, string]> = [
    ["scope_type", "TEXT DEFAULT 'global'"],
    ["branch_id", "INTEGER"],
    ["branch_group", "TEXT"],
    ["is_mandatory", "INTEGER DEFAULT 0"],
    ["allow_branch_override", "INTEGER DEFAULT 1"],
    ["currency_code", "TEXT"],
    ["approval_status", "TEXT DEFAULT 'published'"],
    ["publish_at", "TEXT"],
    ["unpublish_at", "TEXT"],
    ["tax_rate", "REAL DEFAULT 0"],
    ["service_fee", "REAL DEFAULT 0"],
    ["discount_percent", "REAL DEFAULT 0"],
  ];
  for (const [c, d] of customServiceCols) safeAddColumn(targetDb, "website_custom_services", c, d);

  const promoCols: Array<[string, string]> = [
    ["scope_type", "TEXT DEFAULT 'global'"],
    ["branch_id", "INTEGER"],
    ["branch_group", "TEXT"],
    ["is_mandatory", "INTEGER DEFAULT 0"],
    ["promo_code", "TEXT"],
    ["discount_percent", "REAL DEFAULT 0"],
    ["approval_status", "TEXT DEFAULT 'published'"],
    ["publish_at", "TEXT"],
    ["unpublish_at", "TEXT"],
    ["branch_ids_json", "TEXT"],
    ["created_by", "INTEGER"],
  ];
  for (const [c, d] of promoCols) safeAddColumn(targetDb, "website_promotions", c, d);

  const bookingCols: Array<[string, string]> = [
    ["branch_id", "INTEGER DEFAULT 1"],
    ["branch_name_snapshot", "TEXT"],
    ["branch_code_snapshot", "TEXT"],
    ["currency_code", "TEXT DEFAULT 'SAR'"],
    ["exchange_rate_snapshot", "REAL DEFAULT 1.0"],
    ["original_price_snapshot", "REAL"],
    ["base_subtotal_snapshot", "REAL"],
    ["discount_amount_snapshot", "REAL DEFAULT 0"],
    ["tax_amount", "REAL DEFAULT 0"],
    ["fee_amount", "REAL DEFAULT 0"],
    ["idempotency_key", "TEXT"],
    ["service_ref_id", "INTEGER"],
    ["transferred_from_branch_id", "INTEGER"],
    ["transfer_reason", "TEXT"],
    ["transferred_by", "INTEGER"],
    ["transferred_by_name", "TEXT"],
    ["transferred_at", "TEXT"],
    ["snapshot_json", "TEXT"],
    ["legacy_branch_inferred", "INTEGER DEFAULT 0"],
    ["updated_at", "TEXT"],
  ];
  for (const [c, d] of bookingCols) safeAddColumn(targetDb, "website_online_bookings", c, d);

  const inquiryCols: Array<[string, string]> = [
    ["branch_id", "INTEGER DEFAULT 1"],
    ["branch_name_snapshot", "TEXT"],
    ["branch_code_snapshot", "TEXT"],
    ["customer_id", "INTEGER"],
    ["idempotency_key", "TEXT"],
    ["assigned_to_user_id", "INTEGER"],
    ["transferred_from_branch_id", "INTEGER"],
    ["transfer_reason", "TEXT"],
    ["transferred_by", "INTEGER"],
    ["transferred_at", "TEXT"],
    ["reply_notes", "TEXT"],
    ["updated_at", "TEXT"],
  ];
  for (const [c, d] of inquiryCols) safeAddColumn(targetDb, "website_inquiries", c, d);

  // Backfill null branch_id on legacy bookings/inquiries without overwriting existing values
  try {
    const mainB = targetDb.prepare("SELECT id, name, code FROM branches WHERE id = 1").get() as any;
    const defId = mainB?.id || 1;
    const defName = mainB?.name || "الفرع الرئيسي";
    const defCode = mainB?.code || "MAIN-01";
    targetDb
      .prepare(
        `UPDATE website_online_bookings SET
          branch_id = COALESCE(branch_id, ?),
          branch_name_snapshot = COALESCE(NULLIF(TRIM(branch_name_snapshot), ''), ?),
          branch_code_snapshot = COALESCE(NULLIF(TRIM(branch_code_snapshot), ''), ?),
          currency_code = COALESCE(NULLIF(TRIM(currency_code), ''), currency, 'SAR'),
          exchange_rate_snapshot = COALESCE(exchange_rate_snapshot, 1.0),
          legacy_branch_inferred = CASE WHEN branch_id IS NULL THEN 1 ELSE COALESCE(legacy_branch_inferred, 0) END
        WHERE branch_id IS NULL OR branch_name_snapshot IS NULL`
      )
      .run(defId, defName, defCode);

    targetDb
      .prepare(
        `UPDATE website_inquiries SET
          branch_id = COALESCE(branch_id, ?),
          branch_name_snapshot = COALESCE(NULLIF(TRIM(branch_name_snapshot), ''), ?),
          branch_code_snapshot = COALESCE(NULLIF(TRIM(branch_code_snapshot), ''), ?)
        WHERE branch_id IS NULL OR branch_name_snapshot IS NULL`
      )
      .run(defId, defName, defCode);
  } catch {}

  // Ensure every branch has a corresponding row in website_branch_configs (non-destructive)
  try {
    const branchesList = targetDb.prepare("SELECT * FROM branches").all() as any[];
    for (const b of branchesList) {
      targetDb
        .prepare(
          `INSERT OR IGNORE INTO website_branch_configs (
            branch_id, phone, secondary_phone, whatsapp, email, address, working_hours,
            currency_code, tax_rate, service_fee, service_fee_type
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          b.id,
          b.phone || null,
          b.secondary_phone || null,
          b.whatsapp || b.phone || null,
          b.email || null,
          b.address || null,
          b.working_hours || "09:00 ص - 10:00 م",
          normalizeCurrencyName(b.base_currency || "SAR"),
          Number(b.website_tax_rate || 0),
          Number(b.website_service_fee || 0),
          b.website_service_fee_type || "fixed"
        );
    }
  } catch {}

  // Indexes
  safeExec(
    targetDb,
    `
    CREATE INDEX IF NOT EXISTS idx_wob_branch_created ON website_online_bookings(branch_id, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_wob_idempotency ON website_online_bookings(idempotency_key) WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) != '';
    CREATE INDEX IF NOT EXISTS idx_wi_branch_created ON website_inquiries(branch_id, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_wi_idempotency ON website_inquiries(idempotency_key) WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) != '';
    CREATE INDEX IF NOT EXISTS idx_wcs_scope ON website_custom_services(scope_type, branch_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_wp_scope ON website_promotions(scope_type, branch_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_wc_scope_status ON website_contents(scope_type, branch_id, status);
    CREATE INDEX IF NOT EXISTS idx_wbso_branch ON website_branch_service_overrides(branch_id, service_source);
    CREATE INDEX IF NOT EXISTS idx_wtt_entity ON website_transaction_transfers(entity_type, entity_id);
    `
  );
}

export function isHqWebsiteAdmin(user: any): boolean {
  if (!user) return false;
  if (isSuperAdminUser(user)) return true;
  const norm = normalizeRole(user.role, user.username);
  if (norm === "website_manager") {
    if (Number(user.can_access_all_branches) === 1) return true;
    const primaryBranch = Number(user.branch_id || user.default_branch_id || 1);
    return primaryBranch === 1;
  }
  return false;
}

export function canAccessAnyWebsiteAdmin(user: any): boolean {
  if (!user) return false;
  if (isHqWebsiteAdmin(user)) return true;
  if (isBranchManagerUser(user)) return true;
  const norm = normalizeRole(user.role, user.username);
  if (norm === "branch_website_manager" || norm === "website_manager") return true;
  if (Array.isArray(user.allowed_modules) && user.allowed_modules.includes("sys_website")) return true;
  return false;
}

export function getUserBranchWebsiteCapabilities(
  targetDb: any,
  user: any,
  branchId: number
): BranchCapabilities {
  if (isHqWebsiteAdmin(user)) {
    return {
      can_manage_offers: true,
      can_manage_prices: true,
      can_manage_services: true,
      can_manage_content: true,
      can_manage_bookings: true,
      can_manage_inquiries: true,
      can_manage_payments: true,
      can_transfer_bookings: true,
    };
  }

  const branchRow = targetDb.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as any;
  const allowOffersPolicy = Number(branchRow?.allow_local_offers ?? 1) === 1;
  const allowPricePolicy = Number(branchRow?.allow_price_override ?? 1) === 1;
  const allowServicePolicy = Number(branchRow?.allow_service_customization ?? 1) === 1;
  const allowContentPolicy = Number(branchRow?.allow_local_content ?? 1) === 1;

  let userPerm: any = null;
  try {
    userPerm = targetDb
      .prepare("SELECT * FROM website_branch_user_permissions WHERE user_id = ? AND branch_id = ?")
      .get(user.id, branchId);
  } catch {}

  if (!userPerm) {
    return {
      can_manage_offers: allowOffersPolicy,
      can_manage_prices: allowPricePolicy,
      can_manage_services: allowServicePolicy,
      can_manage_content: allowContentPolicy,
      can_manage_bookings: true,
      can_manage_inquiries: true,
      can_manage_payments: true,
      can_transfer_bookings: false,
    };
  }

  return {
    can_manage_offers: allowOffersPolicy && Number(userPerm.can_manage_offers ?? 1) === 1,
    can_manage_prices: allowPricePolicy && Number(userPerm.can_manage_prices ?? 1) === 1,
    can_manage_services: allowServicePolicy && Number(userPerm.can_manage_services ?? 1) === 1,
    can_manage_content: allowContentPolicy && Number(userPerm.can_manage_content ?? 1) === 1,
    can_manage_bookings: Number(userPerm.can_manage_bookings ?? 1) === 1,
    can_manage_inquiries: Number(userPerm.can_manage_inquiries ?? 1) === 1,
    can_manage_payments: Number(userPerm.can_manage_payments ?? 1) === 1,
    can_transfer_bookings: false,
  };
}

export function canUserAccessBranchWebsite(user: any, targetBranchId: number): boolean {
  if (!user) return false;
  if (!canAccessAnyWebsiteAdmin(user)) return false;
  if (isHqWebsiteAdmin(user)) return true;
  const allowed = getAuthorizedBranchIds(user);
  if (allowed === null) return true;
  return allowed.includes(Number(targetBranchId));
}

function safeParseJson<T>(raw: any, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === "object") return raw as T;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function getCurrencyDisplayMeta(currencyInput?: string | null) {
  const code = normalizeCurrencyName(currencyInput || "SAR");
  const activeCurrencies = getActiveCurrencies();
  const row = activeCurrencies.find((c) => normalizeCurrencyName(c.symbol) === code);
  const std = STANDARD_CURRENCIES_META[code];
  return {
    code,
    name: row?.name || std?.name || code,
    decimals: row?.decimal_places ?? std?.decimals ?? 2,
    flag: row?.flag || std?.flag || "💱",
  };
}

export function getPublicActiveWebsiteBranches(targetDb: any = db) {
  const globalSettings = targetDb.prepare("SELECT * FROM website_settings WHERE id = 1").get() as any;
  const rows = targetDb
    .prepare(
      `SELECT b.*, wbc.site_subtitle, wbc.tagline, wbc.phone as wbc_phone, wbc.secondary_phone as wbc_secondary_phone,
              wbc.whatsapp as wbc_whatsapp, wbc.team_notification_phone as wbc_team_phone, wbc.email as wbc_email,
              wbc.address as wbc_address, wbc.working_hours as wbc_working_hours, wbc.hero_title as wbc_hero_title,
              wbc.hero_subtitle as wbc_hero_subtitle, wbc.hero_image_url as wbc_hero_image_url,
              wbc.currency_code as wbc_currency_code, wbc.tax_rate as wbc_tax_rate, wbc.tax_enabled as wbc_tax_enabled,
              wbc.service_fee as wbc_service_fee, wbc.service_fee_type as wbc_service_fee_type,
              wbc.flight_markup_val as wbc_flight_markup, wbc.hotel_markup_val as wbc_hotel_markup, wbc.package_markup_val as wbc_package_markup,
              wbc.promo_code as wbc_promo_code, wbc.promo_discount_percent as wbc_promo_discount,
              wbc.payment_card_enabled as wbc_card_enabled, wbc.payment_bank_enabled as wbc_bank_enabled,
              wbc.payment_cash_enabled as wbc_cash_enabled, wbc.payment_esaalat_enabled as wbc_esaalat_enabled,
              wbc.bank_name as wbc_bank_name, wbc.bank_iban as wbc_bank_iban, wbc.bank_account_name as wbc_bank_account_name,
              wbc.enabled_services_json
       FROM branches b
       LEFT JOIN website_branch_configs wbc ON wbc.branch_id = b.id
       WHERE COALESCE(b.active, 1) = 1 AND COALESCE(b.website_enabled, 1) = 1
       ORDER BY COALESCE(b.website_is_default, 0) DESC, COALESCE(b.website_sort_order, 0) ASC, b.id ASC`
    )
    .all() as any[];

  return rows.map((b) => {
    const inferred = inferBranchCountryMeta(b);
    const currencyCode = normalizeCurrencyName(b.wbc_currency_code || b.base_currency || inferred.currency_code || globalSettings?.currency || "SAR");
    const currencyMeta = getCurrencyDisplayMeta(currencyCode);
    const svcMap = safeParseJson<Record<string, boolean>>(b.enabled_services_json, {});

    const enabledServices: Record<ServiceCategoryKey, boolean> = {
      rides: Number(globalSettings?.rides_enabled ?? 1) === 1 && (svcMap.rides !== false),
      flight: Number(globalSettings?.flight_enabled ?? 1) === 1 && (svcMap.flight !== false),
      hotel: Number(globalSettings?.hotel_enabled ?? 1) === 1 && (svcMap.hotel !== false),
      packages: Number(globalSettings?.packages_enabled ?? 1) === 1 && (svcMap.packages !== false),
      visas: Number(globalSettings?.visas_enabled ?? 1) === 1 && (svcMap.visas !== false),
      bus: Number(globalSettings?.bus_enabled ?? 1) === 1 && (svcMap.bus !== false),
      insurance: Number(globalSettings?.insurance_enabled ?? 1) === 1 && (svcMap.insurance !== false),
    };

    const enabledServicesCount = Object.values(enabledServices).filter(Boolean).length;

    return {
      id: Number(b.id),
      code: b.code || `BR-${b.id}`,
      name: b.name,
      branch_type: b.branch_type || "sub",
      branch_group: b.branch_group || "default",
      country: b.country || "المملكة العربية السعودية",
      country_code: b.country_code || inferred.country_code,
      country_flag: b.country_flag || inferred.country_flag,
      city: b.city || "",
      timezone: b.timezone || inferred.timezone,
      website_is_default: Number(b.website_is_default || 0) === 1,
      website_enabled: Number(b.website_enabled ?? 1) === 1,
      allow_price_override: Number(b.allow_price_override ?? 1) === 1,
      allow_service_customization: Number(b.allow_service_customization ?? 1) === 1,
      allow_local_content: Number(b.allow_local_content ?? 1) === 1,
      allow_local_offers: Number(b.allow_local_offers ?? 1) === 1,
      content_approval_required: Number(b.content_approval_required ?? 0) === 1,
      phone: b.wbc_phone || b.phone || globalSettings?.phone || "",
      secondary_phone: b.wbc_secondary_phone || b.secondary_phone || globalSettings?.secondary_phone || "",
      whatsapp: b.wbc_whatsapp || b.whatsapp || b.phone || globalSettings?.whatsapp || "",
      team_notification_phone: b.wbc_team_phone || b.wbc_whatsapp || b.whatsapp || b.phone || globalSettings?.team_notification_phone || "",
      email: b.wbc_email || b.email || globalSettings?.email || "",
      address: b.wbc_address || b.address || globalSettings?.address || "",
      working_hours: b.wbc_working_hours || b.working_hours || "09:00 ص - 10:00 م",
      site_subtitle: b.site_subtitle || "",
      tagline: b.tagline || "",
      hero_title: b.wbc_hero_title || "",
      hero_subtitle: b.wbc_hero_subtitle || "",
      hero_image_url: b.wbc_hero_image_url || "",
      currency_code: currencyMeta.code,
      currency_name: currencyMeta.name,
      currency_decimals: currencyMeta.decimals,
      tax_enabled: Number(b.wbc_tax_enabled ?? (Number(b.wbc_tax_rate || b.website_tax_rate || 0) > 0 ? 1 : 0)) === 1,
      tax_rate: Number(b.wbc_tax_rate ?? b.website_tax_rate ?? 0),
      service_fee: Number(b.wbc_service_fee ?? b.website_service_fee ?? 0),
      service_fee_type: b.wbc_service_fee_type || b.website_service_fee_type || "fixed",
      flight_markup_val: b.wbc_flight_markup !== null && b.wbc_flight_markup !== undefined ? Number(b.wbc_flight_markup) : Number(globalSettings?.flight_markup_val ?? 5),
      hotel_markup_val: b.wbc_hotel_markup !== null && b.wbc_hotel_markup !== undefined ? Number(b.wbc_hotel_markup) : Number(globalSettings?.hotel_markup_val ?? 8),
      package_markup_val: b.wbc_package_markup !== null && b.wbc_package_markup !== undefined ? Number(b.wbc_package_markup) : Number(globalSettings?.package_markup_val ?? 5),
      promo_code: b.wbc_promo_code || "",
      promo_discount_percent: Number(b.wbc_promo_discount || 0),
      payment_card_enabled: b.wbc_card_enabled !== null && b.wbc_card_enabled !== undefined ? Number(b.wbc_card_enabled) === 1 : Number(globalSettings?.payment_card_enabled ?? 1) === 1,
      payment_bank_enabled: b.wbc_bank_enabled !== null && b.wbc_bank_enabled !== undefined ? Number(b.wbc_bank_enabled) === 1 : Number(globalSettings?.payment_bank_enabled ?? 1) === 1,
      payment_cash_enabled: b.wbc_cash_enabled !== null && b.wbc_cash_enabled !== undefined ? Number(b.wbc_cash_enabled) === 1 : Number(globalSettings?.payment_cash_enabled ?? 1) === 1,
      payment_esaalat_enabled: b.wbc_esaalat_enabled !== null && b.wbc_esaalat_enabled !== undefined ? Number(b.wbc_esaalat_enabled) === 1 : true,
      bank_name: b.wbc_bank_name || globalSettings?.bank_name || "",
      bank_iban: b.wbc_bank_iban || globalSettings?.bank_iban || "",
      bank_account_name: b.wbc_bank_account_name || globalSettings?.bank_account_name || "",
      enabled_services: enabledServices,
      enabled_services_count: enabledServicesCount,
    };
  });
}

export function resolvePublicWebsiteBranch(
  targetDb: any,
  requestedBranchParam?: string | number | null,
  headers?: Record<string, any>,
  countryHint?: string | null
) {
  const activeBranches = getPublicActiveWebsiteBranches(targetDb);
  const rawParam = requestedBranchParam !== undefined && requestedBranchParam !== null ? String(requestedBranchParam).trim() : "";

  let resolved: any = null;
  let explicitNotFound = false;

  if (rawParam) {
    if (/^\d+$/.test(rawParam)) {
      resolved = activeBranches.find((b) => b.id === Number(rawParam)) || null;
    } else {
      const upper = rawParam.toUpperCase();
      resolved =
        activeBranches.find((b) => String(b.code || "").toUpperCase() === upper) ||
        activeBranches.find((b) => String(b.country_code || "").toUpperCase() === upper) ||
        null;
    }
    if (!resolved) explicitNotFound = true;
  }

  // Optional non-forcing Geo/Accept-Language country suggestion
  const cfCountry = String(
    countryHint ||
      headers?.["cf-ipcountry"] ||
      headers?.["x-vercel-ip-country"] ||
      headers?.["x-country-code"] ||
      ""
  )
    .trim()
    .toUpperCase();
  const suggestedBranch = cfCountry
    ? activeBranches.find((b) => String(b.country_code || "").toUpperCase() === cfCountry) || null
    : null;

  if (!resolved) {
    resolved =
      activeBranches.find((b) => b.website_is_default) ||
      activeBranches[0] ||
      null;
  }

  return {
    branch: resolved,
    suggestedBranch: suggestedBranch && resolved && suggestedBranch.id !== resolved.id ? suggestedBranch : null,
    branches: activeBranches,
    explicitNotFound,
  };
}

function isWithinScheduleWindow(publishAt?: string | null, unpublishAt?: string | null): boolean {
  const now = Date.now();
  if (publishAt && String(publishAt).trim()) {
    const p = Date.parse(String(publishAt).replace(" ", "T"));
    if (!isNaN(p) && p > now) return false;
  }
  if (unpublishAt && String(unpublishAt).trim()) {
    const u = Date.parse(String(unpublishAt).replace(" ", "T"));
    if (!isNaN(u) && u < now) return false;
  }
  return true;
}

function matchesBranchScope(row: any, branch: any): boolean {
  const scope = String(row.scope_type || "global").toLowerCase();
  if (scope === "global") {
    if (row.branch_ids_json) {
      const ids = safeParseJson<number[]>(row.branch_ids_json, []);
      if (Array.isArray(ids) && ids.length > 0 && branch) {
        return ids.map(Number).includes(Number(branch.id));
      }
    }
    return true;
  }
  if (scope === "branch_group") {
    return Boolean(branch && String(row.branch_group || "") === String(branch.branch_group || "default"));
  }
  if (scope === "branch") {
    return Boolean(branch && Number(row.branch_id) === Number(branch.id));
  }
  return true;
}

export function resolveBranchScopedPromotionsAndContents(targetDb: any, branch: any) {
  let rawPromotions: any[] = [];
  try {
    rawPromotions = targetDb
      .prepare("SELECT * FROM website_promotions WHERE is_active = 1 ORDER BY sort_order ASC, id DESC")
      .all();
  } catch {}

  const promotions = rawPromotions.filter((p) => {
    const statusOk = !p.approval_status || p.approval_status === "published" || p.approval_status === "active";
    if (!statusOk) return false;
    if (!isWithinScheduleWindow(p.publish_at, p.unpublish_at)) return false;
    return matchesBranchScope(p, branch);
  });

  let rawContents: any[] = [];
  try {
    rawContents = targetDb
      .prepare("SELECT * FROM website_contents WHERE status = 'published' ORDER BY sort_order ASC, id DESC")
      .all();
  } catch {}

  const contents = rawContents.filter((c) => {
    if (!isWithinScheduleWindow(c.publish_at, c.unpublish_at)) return false;
    return matchesBranchScope(c, branch);
  });

  return { promotions, contents };
}

export function convertCatalogPriceToBranch(params: {
  baseAmount: number;
  baseCurrency: string;
  branchCurrency: string;
  allowPriceOverride: boolean;
  policyAllowOverride: boolean;
  override?: any;
  branchTaxRate?: number;
  branchTaxEnabled?: boolean;
  branchServiceFee?: number;
  branchServiceFeeType?: string;
}) {
  const baseCurr = normalizeCurrencyName(params.baseCurrency || "SAR");
  const targetCurr = normalizeCurrencyName(params.branchCurrency || baseCurr);
  const decimals = getCurrencyDecimals(targetCurr);
  const factor = Math.pow(10, decimals);
  const roundAmt = (val: number) => Math.round((Number(val) || 0) * factor) / factor;

  const canOverride = params.allowPriceOverride && params.policyAllowOverride;
  const ov = params.override;

  let effectivePrice: number;
  let fxRate = getConversionMultiplier(baseCurr, targetCurr);
  let convertedBase = baseCurr === targetCurr ? roundAmt(params.baseAmount) : roundAmt(params.baseAmount * fxRate);

  if (canOverride && ov && ov.custom_price !== null && ov.custom_price !== undefined && Number(ov.custom_price) >= 0) {
    const ovCurr = normalizeCurrencyName(ov.currency_code || targetCurr);
    if (ovCurr === targetCurr) {
      effectivePrice = roundAmt(Number(ov.custom_price));
    } else {
      const ovMult = getConversionMultiplier(ovCurr, targetCurr);
      effectivePrice = roundAmt(Number(ov.custom_price) * ovMult);
    }
  } else {
    effectivePrice = convertedBase;
  }

  const discountPct = canOverride && ov?.discount_percent ? Math.min(95, Math.max(0, Number(ov.discount_percent))) : 0;
  const discountedPrice = discountPct > 0 ? roundAmt(effectivePrice * (1 - discountPct / 100)) : effectivePrice;

  const effTaxRate =
    canOverride && ov?.tax_rate !== null && ov?.tax_rate !== undefined
      ? Number(ov.tax_rate)
      : params.branchTaxEnabled
      ? Number(params.branchTaxRate || 0)
      : 0;

  const effFeeRaw =
    canOverride && ov?.service_fee !== null && ov?.service_fee !== undefined && Number(ov.service_fee) > 0
      ? Number(ov.service_fee)
      : Number(params.branchServiceFee || 0);

  const taxAmount = effTaxRate > 0 ? roundAmt((discountedPrice * effTaxRate) / 100) : 0;
  const feeAmount =
    effFeeRaw > 0
      ? params.branchServiceFeeType === "percent"
        ? roundAmt((discountedPrice * effFeeRaw) / 100)
        : roundAmt(effFeeRaw)
      : 0;

  const finalPrice = roundAmt(discountedPrice + taxAmount + feeAmount);

  return {
    base_price: params.baseAmount,
    base_currency: baseCurr,
    converted_base_price: convertedBase,
    effective_price: discountedPrice,
    original_price_before_discount: effectivePrice,
    discount_percent: discountPct,
    tax_rate: effTaxRate,
    tax_amount: taxAmount,
    fee_amount: feeAmount,
    final_price: finalPrice,
    currency_code: targetCurr,
    exchange_rate: fxRate,
    has_branch_override: Boolean(canOverride && ov),
  };
}

export function resolveBranchCatalogAndPricing(targetDb: any, globalSettings: any, branch: any) {
  const baseCurrency = normalizeCurrencyName(globalSettings?.currency || "SAR");
  const branchCurrency = normalizeCurrencyName(branch?.currency_code || baseCurrency);
  const allowPriceOverride = branch ? Boolean(branch.allow_price_override) : true;
  const allowServiceCustom = branch ? Boolean(branch.allow_service_customization) : true;
  const fxRateToBranch = getConversionMultiplier(baseCurrency, branchCurrency);

  // Load overrides & central policies
  const overrideMap = new Map<string, any>();
  if (branch?.id) {
    try {
      const ovRows = targetDb
        .prepare("SELECT * FROM website_branch_service_overrides WHERE branch_id = ?")
        .all(branch.id) as any[];
      for (const r of ovRows) {
        overrideMap.set(`${r.service_source}:${r.service_ref_id}`, r);
      }
    } catch {}
  }

  const policyMap = new Map<string, any>();
  try {
    const pRows = targetDb.prepare("SELECT * FROM website_central_service_policies").all() as any[];
    for (const p of pRows) {
      policyMap.set(`${p.service_source}:${p.service_ref_id}`, p);
    }
  } catch {}

  const checkVisibilityAndPrice = (
    source: string,
    refId: string | number,
    baseAmount: number,
    itemMeta?: { scope_type?: string; branch_id?: number; branch_group?: string; is_mandatory?: number; allow_branch_override?: number; currency_code?: string; approval_status?: string; publish_at?: string; unpublish_at?: string }
  ) => {
    const key = `${source}:${String(refId)}`;
    const policy = policyMap.get(key);
    const ov = overrideMap.get(key);

    if (itemMeta) {
      if (itemMeta.approval_status && !["published", "active"].includes(itemMeta.approval_status)) {
        return { visible: false };
      }
      if (!isWithinScheduleWindow(itemMeta.publish_at, itemMeta.unpublish_at)) {
        return { visible: false };
      }
      if (!matchesBranchScope(itemMeta, branch)) {
        return { visible: false };
      }
    }

    if (policy) {
      if (Number(policy.is_active ?? 1) === 0) return { visible: false };
      if (policy.allowed_branch_ids_json) {
        const ids = safeParseJson<number[]>(policy.allowed_branch_ids_json, []);
        if (Array.isArray(ids) && ids.length > 0 && branch && !ids.map(Number).includes(Number(branch.id))) {
          return { visible: false };
        }
      }
      if (policy.scope_type === "branch_group" && branch && policy.branch_group && policy.branch_group !== branch.branch_group) {
        return { visible: false };
      }
    }

    const isMandatory = Number(policy?.is_mandatory ?? itemMeta?.is_mandatory ?? 0) === 1;
    const policyAllowOverride = Number(policy?.allow_branch_override ?? itemMeta?.allow_branch_override ?? 1) === 1;

    if (!isMandatory && allowServiceCustom && ov && Number(ov.is_enabled) === 0) {
      return { visible: false };
    }

    const effectiveBaseCurr = normalizeCurrencyName(itemMeta?.currency_code || policy?.base_currency || baseCurrency);
    const pricing = convertCatalogPriceToBranch({
      baseAmount: Number(policy?.base_price ?? baseAmount ?? 0),
      baseCurrency: effectiveBaseCurr,
      branchCurrency,
      allowPriceOverride,
      policyAllowOverride,
      override: ov,
      branchTaxRate: branch?.tax_rate || 0,
      branchTaxEnabled: Boolean(branch?.tax_enabled),
      branchServiceFee: branch?.service_fee || 0,
      branchServiceFeeType: branch?.service_fee_type || "fixed",
    });

    return {
      visible: true,
      is_mandatory: isMandatory,
      policy_allow_override: policyAllowOverride,
      override: ov,
      pricing,
    };
  };

  // 1. Flights
  let rawFlights: any[] = [];
  try {
    rawFlights = targetDb
      .prepare(
        `SELECT id, offer_id, airline_code, airline_name, origin, destination,
                departure_time, arrival_time, flight_no, cabin_class, total_fare,
                seat_selection_available, baggage_allowance_kg
         FROM travel_ndc_offers
         WHERE status = 'available'
         ORDER BY id DESC LIMIT 20`
      )
      .all();
  } catch {}

  if (rawFlights.length === 0) {
    rawFlights = [
      { id: 101, flight_no: "SV-1024", airline_name: "الخطوط السعودية", airline_code: "SV", origin: "الرياض (RUH)", destination: "دبي (DXB)", departure_time: "08:30", arrival_time: "11:15", cabin_class: "اقتصادية", total_fare: 850, baggage_allowance_kg: 30 },
      { id: 102, flight_no: "SV-2040", airline_name: "الخطوط السعودية", airline_code: "SV", origin: "جدة (JED)", destination: "القاهرة (CAI)", departure_time: "14:00", arrival_time: "16:20", cabin_class: "اقتصادية", total_fare: 790, baggage_allowance_kg: 30 },
      { id: 103, flight_no: "EK-812", airline_name: "طيران الإمارات", airline_code: "EK", origin: "الرياض (RUH)", destination: "لندن (LHR)", departure_time: "03:45", arrival_time: "12:30", cabin_class: "سياحية مرنة", total_fare: 2850, baggage_allowance_kg: 35 },
      { id: 104, flight_no: "QR-1160", airline_name: "الخطوط القطرية", airline_code: "QR", origin: "الدمام (DMM)", destination: "اسطنبول (IST)", departure_time: "16:50", arrival_time: "22:15", cabin_class: "اقتصادية", total_fare: 1650, baggage_allowance_kg: 30 },
      { id: 105, flight_no: "XY-504", airline_name: "طيران ناس", airline_code: "XY", origin: "الرياض (RUH)", destination: "شرم الشيخ (SSH)", departure_time: "10:15", arrival_time: "12:45", cabin_class: "اقتصادية مخفضة", total_fare: 620, baggage_allowance_kg: 20 },
      { id: 106, flight_no: "MS-651", airline_name: "مصر للطيران", airline_code: "MS", origin: "المدينة (MED)", destination: "القاهرة (CAI)", departure_time: "19:30", arrival_time: "21:10", cabin_class: "اقتصادية", total_fare: 740, baggage_allowance_kg: 30 },
    ];
  }

  const flights = rawFlights
    .map((f) => {
      const res = checkVisibilityAndPrice("flight", f.id, Number(f.total_fare || 0));
      if (!res.visible || !res.pricing) return null;
      return {
        ...f,
        total_fare: res.pricing.effective_price,
        base_price: res.pricing.base_price,
        final_display_price: res.pricing.final_price,
        currency_code: res.pricing.currency_code,
        pricing: res.pricing,
        is_mandatory: res.is_mandatory,
      };
    })
    .filter(Boolean);

  // 2. Hotels
  let rawHotels: any[] = [];
  try {
    rawHotels = targetDb
      .prepare(
        `SELECT id, hotel_name, city, country, star_rating, address, contact_phone,
                contract_type, avg_room_rate, amenities, notes
         FROM travel_hotels_db
         WHERE status = 'active'
         ORDER BY star_rating DESC LIMIT 20`
      )
      .all();
  } catch {}

  const hotels = rawHotels
    .map((h) => {
      const res = checkVisibilityAndPrice("hotel", h.id, Number(h.avg_room_rate || 450));
      if (!res.visible || !res.pricing) return null;
      return {
        ...h,
        avg_room_rate: res.pricing.effective_price,
        base_price: res.pricing.base_price,
        final_display_price: res.pricing.final_price,
        currency_code: res.pricing.currency_code,
        pricing: res.pricing,
        is_mandatory: res.is_mandatory,
      };
    })
    .filter(Boolean);

  // 3. Packages
  let rawPackages: any[] = [];
  try {
    rawPackages = targetDb
      .prepare(
        `SELECT id, package_code, package_name, destination_city, destination_country,
                duration_days, duration_nights, package_type, price_per_person,
                price_double, includes_flight, includes_hotel, includes_transfers,
                includes_visa, status, notes
         FROM travel_packages
         WHERE status = 'active'
         ORDER BY id DESC LIMIT 15`
      )
      .all();
  } catch {}

  const systemPackages = rawPackages
    .map((p) => {
      const res = checkVisibilityAndPrice("package", p.id, Number(p.price_per_person || 0));
      if (!res.visible || !res.pricing) return null;
      return {
        ...p,
        package_name: res.override?.custom_title || p.package_name,
        price_per_person: res.pricing.effective_price,
        base_price: res.pricing.base_price,
        final_display_price: res.pricing.final_price,
        currency_code: res.pricing.currency_code,
        pricing: res.pricing,
        is_mandatory: res.is_mandatory,
      };
    })
    .filter(Boolean);

  // 4. Visas base catalog
  const baseVisas = [
    { id: "v_uk", country: "المملكة المتحدة (بريطانيا - ETA)", type: "تصريح سفر إلكتروني ETA", processing_days: "3 أيام عمل", price: 290, requirements: "جواز سفر ساري المفعول + صورة شخصية" },
    { id: "v_schengen", country: "دول الشنغن (أوروبا)", type: "تأشيرة سياحية موحدة C", processing_days: "10 - 15 يوم عمل", price: 680, requirements: "كشف حساب بنكي 3 أشهر + تعريف بالراتب + حجز طيران وفندق" },
    { id: "v_tr", country: "تركيا", type: "تأشيرة إلكترونية سريعة eVisa", processing_days: "24 ساعة", price: 320, requirements: "جواز سفر صالح لمدة لا تقل عن 6 أشهر" },
    { id: "v_us", country: "الولايات المتحدة الأمريكية", type: "تأشيرة سياحة وزيارة B1/B2", processing_days: "حسب موعد السفارة", price: 1100, requirements: "تعبئة نموذج DS-160 + حجز موعد المقابلة + تسديد الرسوم" },
    { id: "v_eg", country: "مصر", type: "تأشيرة دخول إلكترونية", processing_days: "2 - 4 أيام عمل", price: 210, requirements: "صورة الجواز فقط" },
    { id: "v_az", country: "أذربيجان", type: "تأشيرة سياحية إلكترونية فورية", processing_days: "ساعات معدودة", price: 195, requirements: "صورة جواز السفر واضحة" },
  ];

  const systemVisas = baseVisas
    .map((v) => {
      const res = checkVisibilityAndPrice("visa", v.id, Number(v.price));
      if (!res.visible || !res.pricing) return null;
      return {
        ...v,
        country: res.override?.custom_title || v.country,
        price: res.pricing.effective_price,
        base_price: res.pricing.base_price,
        final_display_price: res.pricing.final_price,
        currency_code: res.pricing.currency_code,
        pricing: res.pricing,
        is_mandatory: res.is_mandatory,
      };
    })
    .filter(Boolean);

  // 5. Buses base catalog
  const baseBuses = [
    { id: "b_ruh_mak", from: "الرياض", to: "مكة المكرمة", operator: "سابتكو VIP النقل الفاخر", departure_time: "08:00 صباحاً", duration: "9 ساعات", price: 180 },
    { id: "b_jed_med", from: "جدة", to: "المدينة المنورة", operator: "قطار الحرمين السريع / باصات حديثة", departure_time: "11:30 صباحاً", duration: "ساعتان", price: 120 },
    { id: "b_ruh_dmm", from: "الرياض", to: "الدمام", operator: "سابتكو بولمان فندقي", departure_time: "14:00 عصراً", duration: "4 ساعات", price: 85 },
    { id: "b_med_mak", from: "المدينة المنورة", to: "مكة المكرمة", operator: "باصات رحلات المعتمرين VIP", departure_time: "16:00 عصراً", duration: "5 ساعات", price: 95 },
  ];

  const buses = baseBuses
    .map((b) => {
      const res = checkVisibilityAndPrice("bus", b.id, Number(b.price));
      if (!res.visible || !res.pricing) return null;
      return {
        ...b,
        price: res.pricing.effective_price,
        base_price: res.pricing.base_price,
        final_display_price: res.pricing.final_price,
        currency_code: res.pricing.currency_code,
        pricing: res.pricing,
        is_mandatory: res.is_mandatory,
      };
    })
    .filter(Boolean);

  // 6. Custom Services & Rides (scoped by global / branch_group / branch + overrides)
  let rawCustomServices: any[] = [];
  try {
    rawCustomServices = targetDb
      .prepare("SELECT * FROM website_custom_services WHERE is_active = 1 ORDER BY sort_order ASC, id DESC")
      .all();
  } catch {}

  const customServices = rawCustomServices
    .map((s) => {
      const res = checkVisibilityAndPrice("custom_service", s.id, Number(s.price || 0), {
        scope_type: s.scope_type,
        branch_id: s.branch_id,
        branch_group: s.branch_group,
        is_mandatory: s.is_mandatory,
        allow_branch_override: s.allow_branch_override,
        currency_code: s.currency_code,
        approval_status: s.approval_status,
        publish_at: s.publish_at,
        unpublish_at: s.unpublish_at,
      });
      if (!res.visible || !res.pricing) return null;
      return {
        ...s,
        title: res.override?.custom_title || s.title,
        subtitle: res.override?.custom_subtitle || s.subtitle,
        price: res.pricing.effective_price,
        base_price: res.pricing.base_price,
        final_display_price: res.pricing.final_price,
        currency_code: res.pricing.currency_code,
        pricing: res.pricing,
        is_mandatory: res.is_mandatory,
        allow_branch_override: res.policy_allow_override,
      };
    })
    .filter(Boolean) as any[];

  const rides = customServices.filter((s) => s.category === "rides");
  const customPackages = customServices
    .filter((s) => s.category === "packages")
    .map((s) => ({
      id: s.id,
      package_name: s.title,
      destination_city: s.destination || s.subtitle || "سياحة متكاملة",
      duration_days: s.duration || "5 أيام",
      price_per_person: s.price,
      base_price: s.base_price,
      final_display_price: s.final_display_price,
      currency_code: s.currency_code,
      pricing: s.pricing,
      notes: s.features || s.subtitle,
      is_custom: true,
    }));
  const customVisas = customServices
    .filter((s) => s.category === "visas")
    .map((s) => ({
      id: `cs_${s.id}`,
      country: s.title,
      type: s.subtitle || "تأشيرة إلكترونية",
      processing_days: s.duration || "3-5 أيام عمل",
      price: s.price,
      base_price: s.base_price,
      final_display_price: s.final_display_price,
      currency_code: s.currency_code,
      pricing: s.pricing,
      requirements: s.features || "جواز سفر ساري المفعول",
      is_custom: true,
    }));

  return {
    rides,
    flights,
    hotels,
    packages: [...customPackages, ...systemPackages],
    visas: [...customVisas, ...systemVisas],
    buses,
    customServices,
    currency_code: branchCurrency,
    base_currency_code: baseCurrency,
    exchange_rate: fxRateToBranch,
    active_branch: branch,
  };
}
