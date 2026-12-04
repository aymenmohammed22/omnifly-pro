import { Router } from "express";
import {
  db,
  masterDb,
  deleteDoubleEntryJournal,
  logAudit,
  registerTenantSchemaInitializer,
} from "../lib/sqlite";
import { ensureSyncMetadataAndTriggers } from "../lib/hybrid-sync-schema";
import { runWithTenant } from "../lib/tenant-context";
import { getAuthUser } from "./auth";

function getExistingTenantIds(): number[] {
  try {
    const rows = masterDb.prepare("SELECT id FROM cloud_tenants WHERE id > 1").all() as Array<{ id: number }>;
    return rows.map((r) => Number(r.id));
  } catch {
    return [];
  }
}

const router = Router();

export type RecycleEntityType =
  | "visa"
  | "customer"
  | "hotel"
  | "booking"
  | "bus_booking"
  | "transport"
  | "passenger";

export type RetentionUnit = "minutes" | "hours" | "days";

interface EntityDescriptor {
  table: string;
  labelAr: string;
  journalSourceTypes: string[];
}

const ENTITY_META: Record<RecycleEntityType, EntityDescriptor> = {
  visa: {
    table: "travel_visas",
    labelAr: "معاملة تأشيرة",
    journalSourceTypes: ["visa", "travel_visa", "travel_visas"],
  },
  customer: {
    table: "customers",
    labelAr: "عميل",
    journalSourceTypes: ["customer", "customer_opening"],
  },
  hotel: {
    table: "travel_hotels",
    labelAr: "حجز فندقي",
    journalSourceTypes: ["hotel", "travel_hotel", "hotel_booking"],
  },
  booking: {
    table: "travel_bookings",
    labelAr: "حجز / تذكرة طيران",
    journalSourceTypes: ["booking", "flight", "flight_booking", "travel_booking"],
  },
  bus_booking: {
    table: "travel_bus_bookings",
    labelAr: "تذكرة نقل بري / حافلة",
    journalSourceTypes: ["bus_booking", "travel_bus_booking", "bus"],
  },
  transport: {
    table: "travel_transports",
    labelAr: "رحلة نقل وتوصيل",
    journalSourceTypes: ["transport", "travel_transport"],
  },
  passenger: {
    table: "travel_passengers",
    labelAr: "ملف مسافر",
    journalSourceTypes: ["passenger"],
  },
};

export function isValidRecycleEntityType(raw: string): raw is RecycleEntityType {
  return Object.prototype.hasOwnProperty.call(ENTITY_META, raw);
}

export function initRecycleBinSchema(): void {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS recycle_bin_settings (
        id INTEGER PRIMARY KEY DEFAULT 1,
        auto_purge_enabled INTEGER NOT NULL DEFAULT 1,
        retention_value INTEGER NOT NULL DEFAULT 30,
        retention_unit TEXT NOT NULL DEFAULT 'days',
        updated_by TEXT,
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      INSERT OR IGNORE INTO recycle_bin_settings (id, auto_purge_enabled, retention_value, retention_unit)
      VALUES (1, 1, 30, 'days');

      CREATE TABLE IF NOT EXISTS system_recycle_bin (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL,
        entity_id INTEGER NOT NULL,
        table_name TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT,
        reference_no TEXT,
        financial_impact REAL DEFAULT 0,
        impact_summary_json TEXT NOT NULL DEFAULT '[]',
        row_data_json TEXT NOT NULL,
        journal_snapshot_json TEXT NOT NULL DEFAULT '[]',
        detached_relations_json TEXT NOT NULL DEFAULT '[]',
        deleted_by_id INTEGER,
        deleted_by_name TEXT,
        delete_reason TEXT,
        deleted_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        expires_at TEXT,
        auto_purge_enabled INTEGER DEFAULT 1
      );

      CREATE INDEX IF NOT EXISTS idx_recycle_bin_type ON system_recycle_bin(entity_type, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_recycle_bin_expires ON system_recycle_bin(expires_at);
    `);
  } catch (err) {
    console.warn("initRecycleBinSchema warning:", err);
  }
}

initRecycleBinSchema();
try {
  ensureSyncMetadataAndTriggers(masterDb, 1, false);
} catch {}
registerTenantSchemaInitializer(initRecycleBinSchema);

export interface RecycleBinSettings {
  id: number;
  auto_purge_enabled: boolean;
  retention_value: number;
  retention_unit: RetentionUnit;
  updated_by?: string | null;
  updated_at?: string | null;
}

export function getRecycleBinSettings(): RecycleBinSettings {
  initRecycleBinSchema();
  const row = db.prepare("SELECT * FROM recycle_bin_settings WHERE id = 1").get() as any;
  const unit: RetentionUnit =
    row?.retention_unit === "minutes" || row?.retention_unit === "hours" || row?.retention_unit === "days"
      ? row.retention_unit
      : "days";
  return {
    id: 1,
    auto_purge_enabled: row ? Boolean(row.auto_purge_enabled) : true,
    retention_value: Math.max(1, Number(row?.retention_value || 30)),
    retention_unit: unit,
    updated_by: row?.updated_by || null,
    updated_at: row?.updated_at || null,
  };
}

export function computeExpiresAtIso(
  autoPurgeEnabled: boolean,
  retentionValue: number,
  retentionUnit: RetentionUnit
): string | null {
  if (!autoPurgeEnabled) return null;
  const val = Math.max(1, Number(retentionValue) || 1);
  let ms = val * 86_400_000;
  if (retentionUnit === "minutes") ms = val * 60_000;
  else if (retentionUnit === "hours") ms = val * 3_600_000;
  return new Date(Date.now() + ms).toISOString();
}

function getAllUserTables(): string[] {
  const rows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'sync_%' AND name != 'system_recycle_bin'"
    )
    .all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

function getTableColumnsInfo(tableName: string): Array<{ name: string; notnull: number; pk: number }> {
  return db.prepare(`PRAGMA table_info("${tableName}")`).all() as any[];
}

function safeCount(sql: string, ...params: any[]): number {
  try {
    const row = db.prepare(sql).get(...params) as { c?: number } | undefined;
    return Number(row?.c || 0);
  } catch {
    return 0;
  }
}

export interface ImpactReason {
  severity: "high" | "medium" | "info";
  code: string;
  title: string;
  detail: string;
}

export interface EntityDeleteImpactAnalysis {
  entityType: RecycleEntityType;
  entityId: number;
  entityLabel: string;
  title: string;
  subtitle: string;
  referenceNo: string;
  warningLevel: "high" | "medium" | "low";
  canRestore: boolean;
  impactReasons: ImpactReason[];
  summaryStats: {
    sellingPrice: number;
    costPrice: number;
    paidAmount: number;
    remainingBalance: number;
    journalCount: number;
    linkedRecordsCount: number;
    linkedBreakdown: Record<string, number>;
  };
}

function buildDisplayMeta(entityType: RecycleEntityType, row: any) {
  if (entityType === "visa") {
    const ref = row.application_number || row.visa_number || row.issued_visa_number || `VSA-${row.id}`;
    const pax = row.passenger_id
      ? (db.prepare("SELECT name_ar, name_en FROM travel_passengers WHERE id = ?").get(row.passenger_id) as any)
      : null;
    const cust = row.customer_id
      ? (db.prepare("SELECT name FROM customers WHERE id = ?").get(row.customer_id) as any)
      : null;
    return {
      title: `${row.visa_type || "تأشيرة"} - ${row.country || ""}`.trim(),
      subtitle: `${pax?.name_ar || pax?.name_en || cust?.name || "معاملة تأشيرة"} (${row.status || "under_process"})`,
      referenceNo: String(ref),
    };
  }
  if (entityType === "customer") {
    return {
      title: String(row.name || `عميل #${row.id}`),
      subtitle: `${row.phone || "بدون هاتف"}${row.affiliated_office_name ? ` • مكتب: ${row.affiliated_office_name}` : ""}`,
      referenceNo: row.account_code || `CUST-${row.id}`,
    };
  }
  if (entityType === "hotel") {
    return {
      title: String(row.hotel_name || `حجز فندقي #${row.id}`),
      subtitle: `${row.guest_name || row.customer_name || ""} • ${row.city || row.city_country || ""} (${row.check_in || "---"})`,
      referenceNo: String(row.booking_ref || row.voucher_number || `HTL-${row.id}`),
    };
  }
  if (entityType === "booking") {
    return {
      title: `تذكرة طيران ${row.origin_city || ""} ← ${row.destination_city || ""}`.trim(),
      subtitle: `${row.airline_supplier || ""} • PNR: ${row.pnr || "---"} • التذكرة: ${row.ticket_number || "---"}`,
      referenceNo: String(row.booking_number || `BK-${row.id}`),
    };
  }
  if (entityType === "bus_booking") {
    return {
      title: `تذكرة نقل بري ${row.origin_city || ""} ← ${row.destination_city || ""}`.trim(),
      subtitle: `${row.passenger_name || row.customer_name || ""} • ${row.company_name || "حافلة"}`,
      referenceNo: String(row.booking_number || row.ticket_number || `BUS-${row.id}`),
    };
  }
  if (entityType === "transport") {
    return {
      title: `${row.service_type || "نقل بري"}: ${row.pickup_location || ""} ← ${row.dropoff_location || ""}`.trim(),
      subtitle: `تاريخ: ${row.pickup_datetime || "---"} • الحالة: ${row.status || "scheduled"}`,
      referenceNo: String(row.transport_number || `TRN-${row.id}`),
    };
  }
  return {
    title: String(row.name_ar || row.name_en || `مسافر #${row.id}`),
    subtitle: `جواز: ${row.passport_number || "---"} • ${row.nationality || ""}`,
    referenceNo: String(row.passport_number || `PAX-${row.id}`),
  };
}

function getLinkedJournals(entityType: RecycleEntityType, entityId: number) {
  const meta = ENTITY_META[entityType];
  const placeholders = meta.journalSourceTypes.map(() => "?").join(", ");
  const entries = db
    .prepare(`SELECT * FROM journal_entries WHERE source_type IN (${placeholders}) AND source_id = ?`)
    .all(...meta.journalSourceTypes, entityId) as any[];
  return entries.map((je) => {
    const lines = db
      .prepare(
        `SELECT l.*, a.code as resolved_account_code
         FROM journal_entry_lines l
         LEFT JOIN accounts a ON a.id = l.account_id
         WHERE l.journal_entry_id = ?`
      )
      .all(je.id) as any[];
    return { entry: je, lines };
  });
}

export function analyzeEntityDeleteImpact(
  entityType: RecycleEntityType,
  entityId: number
): EntityDeleteImpactAnalysis | null {
  const meta = ENTITY_META[entityType];
  const row = db.prepare(`SELECT * FROM "${meta.table}" WHERE id = ?`).get(entityId) as any;
  if (!row) return null;

  const display = buildDisplayMeta(entityType, row);
  const journals = getLinkedJournals(entityType, entityId);
  const reasons: ImpactReason[] = [];
  const linkedBreakdown: Record<string, number> = {};

  const sellingPrice = Number(row.selling_price || row.total_amount || 0);
  const costPrice = Number(row.cost_price || 0);
  const paidAmount = Number(row.paid_amount || 0);
  const remainingBalance = Number(row.remaining_balance ?? Math.max(0, sellingPrice - paidAmount));

  // Financial & Journal Impact
  if (journals.length > 0) {
    reasons.push({
      severity: "high",
      code: "accounting_journals",
      title: `عكس وحذف ${journals.length} قيد/قيود محاسبية مرتبطة`,
      detail:
        "سيتم عكس أثر القيود المحاسبية مؤقتاً من أرصدة الصندوق والعملاء والموردين والإيرادات وإلغاء ترحيلها، مع حفظ نسخة كاملة منها لاستعادتها عند التراجع.",
    });
  }

  if (paidAmount > 0 || Number(row.supplier_paid_amount || 0) > 0) {
    reasons.push({
      severity: "high",
      code: "paid_balances",
      title: "وجود مبالغ مدفوعة أو محصلة",
      detail: `توجد مبالغ محصلة من العميل (${paidAmount.toLocaleString()}) أو مسددة للمورد (${Number(row.supplier_paid_amount || 0).toLocaleString()}). سينعكس حذفها فوراً في كشوف الحساب والتقارير المالية حتى يتم استعادتها.`,
    });
  } else if (sellingPrice > 0 || costPrice > 0) {
    reasons.push({
      severity: "medium",
      code: "unpaid_balances",
      title: "التأثير على المبيعات والتكاليف والذمم",
      detail: `قيمة البيع (${sellingPrice.toLocaleString()}) والتكلفة (${costPrice.toLocaleString()}) ستُزال من كشوف المبيعات والذمم المالية بمجرد النقل إلى سلة المحذوفات.`,
    });
  }

  // Entity-specific business impact checks
  if (entityType === "booking") {
    if (row.status === "confirmed" || row.ticket_number || row.payment_status === "paid") {
      reasons.push({
        severity: "high",
        code: "confirmed_flight_ticket",
        title: "تذكرة طيران مؤكدة أو مدفوعة",
        detail: `هذه التذكرة (${row.ticket_number || row.pnr || row.booking_number}) حالتها (${row.status || "confirmed"})، ونقلها للمحذوفات سيؤثر على تقارير مبيعات الطيران وقيود BSP/المورد لحين استعادتها.`,
      });
    }
    const refunds = safeCount("SELECT COUNT(*) as c FROM travel_ticket_refunds WHERE booking_id = ?", entityId);
    const mods = safeCount("SELECT COUNT(*) as c FROM travel_booking_modifications WHERE booking_id = ?", entityId);
    const docs = safeCount("SELECT COUNT(*) as c FROM travel_documents WHERE booking_id = ?", entityId);
    if (refunds) linkedBreakdown["طلبات استرجاع تذاكر"] = refunds;
    if (mods) linkedBreakdown["طلبات تعديل رحلات"] = mods;
    if (docs) linkedBreakdown["مستندات مرفقة"] = docs;
  } else if (entityType === "visa") {
    if (["issued", "approved", "sent_to_embassy", "delivered", "مؤشرة", "مسلمة للعميل"].includes(String(row.status || ""))) {
      reasons.push({
        severity: "high",
        code: "active_visa_status",
        title: `المعاملة في حالة متقدمة (${row.status})`,
        detail:
          "توجد إجراءات قنصلية أو سفارة/مكتب مفوض مرتبطة بهذه التأشيرة. قد تتأثر تقارير المعاملات الجارية أو المسلمة وبيانات المتابعة.",
      });
    }
    const docs = safeCount("SELECT COUNT(*) as c FROM travel_documents WHERE visa_id = ?", entityId);
    if (docs) linkedBreakdown["مستندات تأشيرة مرفقة"] = docs;
  } else if (entityType === "hotel") {
    if (row.status === "confirmed" || row.confirmation_number || row.voucher_number) {
      reasons.push({
        severity: "high",
        code: "confirmed_hotel_voucher",
        title: "حجز فندقي مؤكد بقسيمة/رقم تأكيد",
        detail: `الحجز الفندقي (${row.hotel_name || ""}) يحمل مرجع تأكيد (${row.confirmation_number || row.voucher_number || row.booking_ref}). حذفُه سيزيل الحجز والقسيمة من قائمة الإقامات النشطة وكشف الفنادق.`,
      });
    }
  } else if (entityType === "bus_booking" || entityType === "transport") {
    if (row.status === "confirmed" || row.ticket_number) {
      reasons.push({
        severity: "medium",
        code: "confirmed_land_ticket",
        title: "تذكرة/رحلة نقل بري صادرة",
        detail: "سيؤدي الحذف إلى إزالة التذكرة من رحلات النقل البري وعكس مستحقات شركة النقل والعميل.",
      });
    }
  } else if (entityType === "customer") {
    const custBalance = Number(row.balance || 0);
    if (Math.abs(custBalance) > 0.001) {
      reasons.push({
        severity: "high",
        code: "customer_balance",
        title: `العميل لديه رصيد حالي (${custBalance.toLocaleString()})`,
        detail: "يحتوي ملف العميل على رصيد مالي مفتوح في النظام. سيؤدي فك الارتباط إلى إخفاء حسابه من قوائم العملاء حتى الاستعادة.",
      });
    }
    const cVisas = safeCount("SELECT COUNT(*) as c FROM travel_visas WHERE customer_id = ?", entityId);
    const cBookings = safeCount("SELECT COUNT(*) as c FROM travel_bookings WHERE customer_id = ?", entityId);
    const cHotels = safeCount("SELECT COUNT(*) as c FROM travel_hotels WHERE customer_id = ?", entityId);
    const cBus = safeCount("SELECT COUNT(*) as c FROM travel_bus_bookings WHERE customer_id = ?", entityId);
    const cTransports = safeCount("SELECT COUNT(*) as c FROM travel_transports WHERE customer_id = ?", entityId);
    const cPassengers = safeCount("SELECT COUNT(*) as c FROM travel_passengers WHERE customer_id = ?", entityId);
    const cOrders = safeCount("SELECT COUNT(*) as c FROM orders WHERE customer_id = ?", entityId);
    const cInvoices = safeCount("SELECT COUNT(*) as c FROM travel_invoices WHERE customer_id = ?", entityId);
    if (cVisas) linkedBreakdown["معاملات تأشيرات"] = cVisas;
    if (cBookings) linkedBreakdown["تذاكر طيران"] = cBookings;
    if (cHotels) linkedBreakdown["حجوزات فنادق"] = cHotels;
    if (cBus) linkedBreakdown["تذاكر نقل بري"] = cBus;
    if (cTransports) linkedBreakdown["رحلات توصيل"] = cTransports;
    if (cPassengers) linkedBreakdown["مسافرون مرتبطون"] = cPassengers;
    if (cOrders) linkedBreakdown["فواتير نقاط بيع"] = cOrders;
    if (cInvoices) linkedBreakdown["فواتير سفر"] = cInvoices;
  } else if (entityType === "passenger") {
    const pVisas = safeCount("SELECT COUNT(*) as c FROM travel_visas WHERE passenger_id = ?", entityId);
    const pBookings = safeCount("SELECT COUNT(*) as c FROM travel_bookings WHERE passenger_id = ?", entityId);
    const pHotels = safeCount("SELECT COUNT(*) as c FROM travel_hotels WHERE passenger_id = ?", entityId);
    const pBus = safeCount("SELECT COUNT(*) as c FROM travel_bus_bookings WHERE passenger_id = ?", entityId);
    if (pVisas) linkedBreakdown["تأشيرات مرتبطة"] = pVisas;
    if (pBookings) linkedBreakdown["حجوزات طيران مرتبطة"] = pBookings;
    if (pHotels) linkedBreakdown["حجوزات فنادق مرتبطة"] = pHotels;
    if (pBus) linkedBreakdown["تذاكر حافلات مرتبطة"] = pBus;
  }

  const totalLinked = Object.values(linkedBreakdown).reduce((a, b) => a + b, 0);
  if (totalLinked > 0) {
    const detailsText = Object.entries(linkedBreakdown)
      .map(([k, v]) => `${k}: ${v}`)
      .join("، ");
    reasons.push({
      severity: "high",
      code: "linked_children",
      title: `فك ارتباط ${totalLinked} سجلات مرتبطة مؤقتاً`,
      detail: `سيتم فك ربط السجلات المرتبطة (${detailsText}) مؤقتاً دون مسحها، وتخزين مراجع الربط لإعادة وصلها تلقائياً عند التراجع/الاستعادة.`,
    });
  }

  reasons.push({
    severity: "info",
    code: "recycle_bin_protection",
    title: "حماية سلة المحذوفات وإمكانية التراجع",
    detail:
      "لن يتم إتلاف السجل نهائياً الآن؛ بل يُحفظ مع قيوده وروابطه في سلة المحذوفات ويمكنك التراجع فورياً أو استعادته قبل انتهاء المؤقت المحدد في الإعدادات.",
  });

  const warningLevel: "high" | "medium" | "low" = reasons.some((r) => r.severity === "high")
    ? "high"
    : reasons.some((r) => r.severity === "medium")
      ? "medium"
      : "low";

  return {
    entityType,
    entityId,
    entityLabel: meta.labelAr,
    title: display.title,
    subtitle: display.subtitle,
    referenceNo: display.referenceNo,
    warningLevel,
    canRestore: true,
    impactReasons: reasons,
    summaryStats: {
      sellingPrice,
      costPrice,
      paidAmount,
      remainingBalance,
      journalCount: journals.length,
      linkedRecordsCount: totalLinked,
      linkedBreakdown,
    },
  };
}

interface DetachedRelationSnapshot {
  mode: "nulled_fk" | "deleted_row";
  table: string;
  pkCol?: string;
  pkValue?: any;
  col?: string;
  prevValue?: any;
  row?: Record<string, any>;
}

export function archiveEntityToRecycleBin(params: {
  entityType: RecycleEntityType;
  entityId: number;
  userId?: number | null;
  userName?: string | null;
  reason?: string | null;
}): {
  recycleBinId: number;
  expiresAt: string | null;
  impact: EntityDeleteImpactAnalysis;
} {
  initRecycleBinSchema();
  const { entityType, entityId, userId, userName, reason } = params;
  const meta = ENTITY_META[entityType];

  const txResult = db.transaction(() => {
    const impact = analyzeEntityDeleteImpact(entityType, entityId);
    if (!impact) {
      throw new Error("السجل المطلوب غير موجود أو تم حذفه مسبقاً");
    }
    const row = db.prepare(`SELECT * FROM "${meta.table}" WHERE id = ?`).get(entityId) as Record<string, any>;
    if (!row) {
      throw new Error("السجل المطلوب غير موجود");
    }

    // 1. Snapshot and reverse active double-entry journal entries
    const journalSnapshots = getLinkedJournals(entityType, entityId);
    for (const js of journalSnapshots) {
      try {
        deleteDoubleEntryJournal(Number(js.entry.id));
      } catch (err) {
        console.warn(`Recycle bin reverse journal #${js.entry.id}:`, err);
      }
    }

    // 2. Snapshot & detach or archive all FK references across database so parent delete succeeds cleanly
    const detachedRelations: DetachedRelationSnapshot[] = [];
    const tables = getAllUserTables();

    for (const childTable of tables) {
      if (childTable === meta.table) continue;
      let fks: any[] = [];
      try {
        fks = db.prepare(`PRAGMA foreign_key_list("${childTable}")`).all() as any[];
      } catch {
        continue;
      }
      const matchingFks = fks.filter((fk) => fk.table === meta.table && fk.to === "id");
      if (matchingFks.length === 0) continue;

      const colsInfo = getTableColumnsInfo(childTable);
      const pkColInfo = colsInfo.find((c) => c.pk === 1) || colsInfo[0];
      const pkCol = pkColInfo?.name || "id";

      for (const fk of matchingFks) {
        const colName = fk.from;
        const colMeta = colsInfo.find((c) => c.name === colName);
        let childRows: any[] = [];
        try {
          childRows = db.prepare(`SELECT * FROM "${childTable}" WHERE "${colName}" = ?`).all(entityId) as any[];
        } catch {
          continue;
        }
        if (childRows.length === 0) continue;

        const isCascade = String(fk.on_delete || "").toUpperCase() === "CASCADE";
        const isNullable = !colMeta || colMeta.notnull === 0;

        if (!isCascade && isNullable) {
          for (const cr of childRows) {
            detachedRelations.push({
              mode: "nulled_fk",
              table: childTable,
              pkCol,
              pkValue: cr[pkCol],
              col: colName,
              prevValue: cr[colName],
            });
          }
          db.prepare(`UPDATE "${childTable}" SET "${colName}" = NULL WHERE "${colName}" = ?`).run(entityId);
        } else {
          for (const cr of childRows) {
            detachedRelations.push({
              mode: "deleted_row",
              table: childTable,
              row: cr,
            });
          }
          db.prepare(`DELETE FROM "${childTable}" WHERE "${colName}" = ?`).run(entityId);
        }
      }
    }

    // 3. Delete main row
    db.prepare(`DELETE FROM "${meta.table}" WHERE id = ?`).run(entityId);

    // 4. Compute expiration according to recycle_bin_settings
    const settings = getRecycleBinSettings();
    const expiresAt = computeExpiresAtIso(
      settings.auto_purge_enabled,
      settings.retention_value,
      settings.retention_unit
    );

    const ins = db
      .prepare(
        `INSERT INTO system_recycle_bin (
          entity_type, entity_id, table_name, title, subtitle, reference_no,
          financial_impact, impact_summary_json, row_data_json, journal_snapshot_json,
          detached_relations_json, deleted_by_id, deleted_by_name, delete_reason,
          expires_at, auto_purge_enabled
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entityType,
        entityId,
        meta.table,
        impact.title,
        impact.subtitle,
        impact.referenceNo,
        impact.summaryStats.sellingPrice || Number(row.balance || 0) || 0,
        JSON.stringify(impact.impactReasons),
        JSON.stringify(row),
        JSON.stringify(journalSnapshots),
        JSON.stringify(detachedRelations),
        userId ?? null,
        userName || "مستخدم النظام",
        reason || null,
        expiresAt,
        settings.auto_purge_enabled ? 1 : 0
      );

    logAudit(
      userId ?? 1,
      userName || "النظام",
      `نقل إلى سلة المحذوفات (${meta.labelAr})`,
      `تم نقل ${meta.labelAr} (${impact.title} - ${impact.referenceNo}) إلى سلة المحذوفات`
    );

    return {
      recycleBinId: Number(ins.lastInsertRowid),
      expiresAt,
      impact,
    };
  })();

  return txResult;
}

export function restoreRecycleBinItem(params: {
  binId: number;
  userId?: number | null;
  userName?: string | null;
}) {
  initRecycleBinSchema();
  const { binId, userId, userName } = params;

  return db.transaction(() => {
    const item = db.prepare("SELECT * FROM system_recycle_bin WHERE id = ?").get(binId) as any;
    if (!item) {
      throw new Error("العنصر غير موجود في سلة المحذوفات");
    }

    const rowData = JSON.parse(item.row_data_json || "{}") as Record<string, any>;
    const journals = JSON.parse(item.journal_snapshot_json || "[]") as Array<{ entry: any; lines: any[] }>;
    const detached = JSON.parse(item.detached_relations_json || "[]") as DetachedRelationSnapshot[];

    const tableCols = new Set(getTableColumnsInfo(item.table_name).map((c) => c.name));
    const filteredEntries = Object.entries(rowData).filter(([col]) => tableCols.has(col) && col !== "sync_uuid");

    // Check if original ID is free; if taken, reinsert letting SQLite assign new ID
    const existingSameId = db.prepare(`SELECT id FROM "${item.table_name}" WHERE id = ?`).get(item.entity_id);
    const entriesToInsert = existingSameId
      ? filteredEntries.filter(([col]) => col !== "id")
      : filteredEntries;

    const colNames = entriesToInsert.map(([c]) => `"${c}"`).join(", ");
    const placeholders = entriesToInsert.map(() => "?").join(", ");
    const values = entriesToInsert.map(([, v]) => v);

    let restoredId = Number(item.entity_id);
    try {
      const res = db
        .prepare(`INSERT INTO "${item.table_name}" (${colNames}) VALUES (${placeholders})`)
        .run(...values);
      if (existingSameId) {
        restoredId = Number(res.lastInsertRowid);
      }
    } catch (insertErr: any) {
      // Handle UNIQUE field collision (e.g., booking_number/visa_number) by suffixing -RESTORED if needed
      const msg = String(insertErr?.message || "");
      if (msg.includes("UNIQUE constraint failed")) {
        const patchedEntries = entriesToInsert.map(([c, v]) => {
          if (
            typeof v === "string" &&
            ["booking_number", "visa_number", "application_number", "booking_ref", "transport_number"].includes(c)
          ) {
            return [c, `${v}-R${Date.now().toString().slice(-4)}`] as [string, any];
          }
          return [c, v] as [string, any];
        });
        const pRes = db
          .prepare(
            `INSERT INTO "${item.table_name}" (${patchedEntries.map(([c]) => `"${c}"`).join(", ")}) VALUES (${patchedEntries.map(() => "?").join(", ")})`
          )
          .run(...patchedEntries.map(([, v]) => v));
        restoredId = Number(pRes.lastInsertRowid);
      } else {
        throw insertErr;
      }
    }

    // Restore detached FK links and deleted child rows
    for (const rel of detached) {
      try {
        if (rel.mode === "nulled_fk" && rel.pkCol && rel.col) {
          db.prepare(
            `UPDATE "${rel.table}" SET "${rel.col}" = ? WHERE "${rel.pkCol}" = ? AND "${rel.col}" IS NULL`
          ).run(restoredId, rel.pkValue);
        } else if (rel.mode === "deleted_row" && rel.row) {
          const childCols = new Set(getTableColumnsInfo(rel.table).map((c) => c.name));
          const childEntries = Object.entries(rel.row).filter(([c]) => childCols.has(c) && c !== "sync_uuid");
          if (childEntries.length > 0) {
            db.prepare(
              `INSERT OR IGNORE INTO "${rel.table}" (${childEntries.map(([c]) => `"${c}"`).join(", ")}) VALUES (${childEntries.map(() => "?").join(", ")})`
            ).run(...childEntries.map(([, v]) => v));
          }
        }
      } catch (relErr) {
        console.warn("Restore detached relation notice:", relErr);
      }
    }

    // Restore reversed accounting journal entries & reapply account balances
    for (const js of journals) {
      try {
        const je = js.entry;
        const jeCols = new Set(getTableColumnsInfo("journal_entries").map((c) => c.name));
        const safeJe = { ...je, source_id: restoredId };
        const existingJeNum = db
          .prepare("SELECT id FROM journal_entries WHERE entry_number = ?")
          .get(safeJe.entry_number);
        if (existingJeNum) {
          safeJe.entry_number = `${safeJe.entry_number}-R${Date.now().toString().slice(-4)}`;
        }
        const existingJeId = db.prepare("SELECT id FROM journal_entries WHERE id = ?").get(safeJe.id);
        const jeEntries = Object.entries(safeJe).filter(
          ([c]) => jeCols.has(c) && c !== "sync_uuid" && (!existingJeId || c !== "id")
        );
        const jRes = db
          .prepare(
            `INSERT INTO journal_entries (${jeEntries.map(([c]) => `"${c}"`).join(", ")}) VALUES (${jeEntries.map(() => "?").join(", ")})`
          )
          .run(...jeEntries.map(([, v]) => v));
        const restoredJeId = existingJeId ? Number(jRes.lastInsertRowid) : Number(safeJe.id);

        const jelCols = new Set(getTableColumnsInfo("journal_entry_lines").map((c) => c.name));
        for (const line of js.lines || []) {
          let acc: any = null;
          if (line.account_id) {
            acc = db.prepare("SELECT id, type, code FROM accounts WHERE id = ?").get(line.account_id);
          }
          if (!acc && (line.account_code || line.resolved_account_code)) {
            acc = db
              .prepare("SELECT id, type, code FROM accounts WHERE code = ?")
              .get(line.account_code || line.resolved_account_code);
          }
          if (!acc) continue;

          const cleanLine: Record<string, any> = {
            ...line,
            journal_entry_id: restoredJeId,
            account_id: acc.id,
            account_code: acc.code,
          };
          delete cleanLine.resolved_account_code;
          const lineEntries = Object.entries(cleanLine).filter(
            ([c]) => jelCols.has(c) && c !== "id" && c !== "sync_uuid"
          );
          db.prepare(
            `INSERT INTO journal_entry_lines (${lineEntries.map(([c]) => `"${c}"`).join(", ")}) VALUES (${lineEntries.map(() => "?").join(", ")})`
          ).run(...lineEntries.map(([, v]) => v));

          const isDebitNormal = ["asset", "expense", "cogs", "wastage"].includes(acc.type);
          const debit = Number(line.debit || 0);
          const credit = Number(line.credit || 0);
          const delta = isDebitNormal ? debit - credit : credit - debit;
          db.prepare("UPDATE accounts SET balance = balance + ? WHERE id = ?").run(delta, acc.id);
        }
      } catch (jeErr) {
        console.warn("Restore journal snapshot notice:", jeErr);
      }
    }

    db.prepare("DELETE FROM system_recycle_bin WHERE id = ?").run(binId);

    logAudit(
      userId ?? 1,
      userName || "النظام",
      "استعادة من سلة المحذوفات (تراجع)",
      `تم استعادة ${item.title} (${item.reference_no || ""}) إلى السجلات النشطة`
    );

    return {
      restoredId,
      entityType: item.entity_type,
      title: item.title,
      referenceNo: item.reference_no,
    };
  })();
}

export function purgeExpiredRecycleBinItems(): number {
  initRecycleBinSchema();
  const nowMs = Date.now();
  const rows = db
    .prepare("SELECT id, expires_at FROM system_recycle_bin WHERE auto_purge_enabled = 1 AND expires_at IS NOT NULL")
    .all() as Array<{ id: number; expires_at: string }>;

  let purged = 0;
  for (const r of rows) {
    const expMs = Date.parse(r.expires_at);
    if (!Number.isNaN(expMs) && expMs <= nowMs) {
      db.prepare("DELETE FROM system_recycle_bin WHERE id = ?").run(r.id);
      purged++;
    }
  }
  return purged;
}

// Background auto-purge every 60 seconds across master & active tenant DBs
const purgeTimer = setInterval(() => {
  try {
    purgeExpiredRecycleBinItems();
    const tenantIds = getExistingTenantIds().filter((id) => id > 1);
    for (const tid of tenantIds) {
      runWithTenant(tid, () => {
        try {
          purgeExpiredRecycleBinItems();
        } catch {}
      });
    }
  } catch {}
}, 60_000);
purgeTimer.unref?.();

// ─────────────────────────────────────────────────────────────────────────────
// API ROUTES
// ─────────────────────────────────────────────────────────────────────────────

router.get("/recycle-bin/settings", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  res.json(getRecycleBinSettings());
});

router.put("/recycle-bin/settings", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initRecycleBinSchema();

  const { auto_purge_enabled, retention_value, retention_unit, apply_to_existing = true } = req.body || {};
  const enabled = auto_purge_enabled !== undefined ? Boolean(auto_purge_enabled) : true;
  const val = Math.max(1, Math.min(36500, Number(retention_value || 30)));
  const unit: RetentionUnit =
    retention_unit === "minutes" || retention_unit === "hours" || retention_unit === "days"
      ? retention_unit
      : "days";

  db.prepare(
    `UPDATE recycle_bin_settings
     SET auto_purge_enabled = ?, retention_value = ?, retention_unit = ?, updated_by = ?, updated_at = datetime('now', 'localtime')
     WHERE id = 1`
  ).run(enabled ? 1 : 0, val, unit, user.name || user.username);

  if (apply_to_existing) {
    const nextExp = computeExpiresAtIso(enabled, val, unit);
    db.prepare("UPDATE system_recycle_bin SET auto_purge_enabled = ?, expires_at = ?").run(
      enabled ? 1 : 0,
      nextExp
    );
  }

  logAudit(
    user.id,
    user.name,
    "تحديث إعدادات المحذوفات",
    enabled ? `الحذف التلقائي بعد ${val} ${unit}` : "تم إيقاف الحذف التلقائي (حفظ دائم في سلة المحذوفات)"
  );

  res.json({ ok: true, settings: getRecycleBinSettings() });
});

router.get("/recycle-bin/impact/:entityType/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  const { entityType, id } = req.params;
  if (!isValidRecycleEntityType(entityType)) {
    return res.status(400).json({ error: "نوع السجل غير مدعوم" });
  }
  const numId = Number(id);
  if (!numId) {
    return res.status(400).json({ error: "معرف السجل غير صالح" });
  }

  const impact = analyzeEntityDeleteImpact(entityType, numId);
  if (!impact) {
    return res.status(404).json({ error: "السجل غير موجود" });
  }
  res.json(impact);
});

router.get("/recycle-bin", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initRecycleBinSchema();

  // Purge any expired records on read as well so counts remain live
  purgeExpiredRecycleBinItems();

  const entityType = String(req.query.entity_type || "all");
  const search = String(req.query.search || "").trim();

  let sql = `SELECT * FROM system_recycle_bin WHERE 1=1`;
  const params: any[] = [];
  if (entityType !== "all" && isValidRecycleEntityType(entityType)) {
    sql += ` AND entity_type = ?`;
    params.push(entityType);
  }
  if (search) {
    sql += ` AND (title LIKE ? OR subtitle LIKE ? OR reference_no LIKE ? OR deleted_by_name LIKE ?)`;
    const pat = `%${search}%`;
    params.push(pat, pat, pat, pat);
  }
  sql += ` ORDER BY id DESC LIMIT 300`;

  const rows = db.prepare(sql).all(...params) as any[];
  const items = rows.map((r) => {
    let impactReasons: ImpactReason[] = [];
    let journalsCount = 0;
    let detachedCount = 0;
    try { impactReasons = JSON.parse(r.impact_summary_json || "[]"); } catch {}
    try { journalsCount = (JSON.parse(r.journal_snapshot_json || "[]") as any[]).length; } catch {}
    try { detachedCount = (JSON.parse(r.detached_relations_json || "[]") as any[]).length; } catch {}

    const expiresMs = r.expires_at ? Date.parse(r.expires_at) : null;
    const remainingMs = expiresMs && !Number.isNaN(expiresMs) ? Math.max(0, expiresMs - Date.now()) : null;

    return {
      id: Number(r.id),
      entity_type: r.entity_type,
      entity_label: isValidRecycleEntityType(r.entity_type) ? ENTITY_META[r.entity_type as RecycleEntityType].labelAr : r.entity_type,
      entity_id: Number(r.entity_id),
      table_name: r.table_name,
      title: r.title,
      subtitle: r.subtitle,
      reference_no: r.reference_no,
      financial_impact: Number(r.financial_impact || 0),
      impact_reasons: impactReasons,
      journals_count: journalsCount,
      detached_count: detachedCount,
      deleted_by_id: r.deleted_by_id,
      deleted_by_name: r.deleted_by_name,
      delete_reason: r.delete_reason,
      deleted_at: r.deleted_at,
      expires_at: r.expires_at,
      auto_purge_enabled: Boolean(r.auto_purge_enabled),
      remaining_ms: remainingMs,
    };
  });

  const statsRows = db
    .prepare("SELECT entity_type, COUNT(*) as count FROM system_recycle_bin GROUP BY entity_type")
    .all() as Array<{ entity_type: string; count: number }>;
  const countsByType: Record<string, number> = { all: 0 };
  for (const s of statsRows) {
    countsByType[s.entity_type] = Number(s.count || 0);
    countsByType.all += Number(s.count || 0);
  }

  res.json({
    items,
    counts: countsByType,
    settings: getRecycleBinSettings(),
  });
});

router.post("/recycle-bin/:id/restore", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  try {
    const result = restoreRecycleBinItem({
      binId: Number(req.params.id),
      userId: user.id,
      userName: user.name || user.username,
    });
    res.json({ ok: true, ...result, message: `تمت استعادة (${result.title}) بنجاح` });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "فشلت استعادة السجل" });
  }
});

router.delete("/recycle-bin/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initRecycleBinSchema();

  const item = db.prepare("SELECT id, title, reference_no FROM system_recycle_bin WHERE id = ?").get(req.params.id) as any;
  if (!item) return res.status(404).json({ error: "العنصر غير موجود" });

  db.prepare("DELETE FROM system_recycle_bin WHERE id = ?").run(req.params.id);
  logAudit(user.id, user.name, "حذف نهائي من سلة المحذوفات", `حذف نهائي لـ ${item.title} (${item.reference_no || ""})`);
  res.json({ ok: true });
});

router.post("/recycle-bin/empty", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initRecycleBinSchema();

  const { entity_type } = req.body || {};
  let deleted = 0;
  if (entity_type && entity_type !== "all" && isValidRecycleEntityType(entity_type)) {
    const r = db.prepare("DELETE FROM system_recycle_bin WHERE entity_type = ?").run(entity_type);
    deleted = Number(r.changes || 0);
  } else {
    const r = db.prepare("DELETE FROM system_recycle_bin").run();
    deleted = Number(r.changes || 0);
  }

  logAudit(user.id, user.name, "تفريغ سلة المحذوفات", `تم حذف ${deleted} عنصر نهائياً من سلة المحذوفات`);
  res.json({ ok: true, deleted });
});

router.post("/recycle-bin/run-purge", (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  const purged = purgeExpiredRecycleBinItems();
  res.json({ ok: true, purged });
});

export default router;
