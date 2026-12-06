import { Router } from "express";
import { db, createDoubleEntryJournal, updateDoubleEntryJournal, deleteDoubleEntryJournal, deleteDoubleEntryJournalBySource, syncSupplierAccounts, syncCustomerAccounts, ensureTravelVisasColumns, ensureTravelHotelsColumns, ensureTravelEmbassiesTable } from "../lib/sqlite";
import { getAuthUser } from "./auth";
import { recordAuditLog } from "./audit";
import { triggerTravelNotificationEvent, applyPassengerWhatsAppAutomation, getRequestOrigin, dispatchViaActiveGateways, triggerEmbassyAutoNotification } from "./travel-notifications";
import { getCustomerAccountCode, getSupplierAccountCode } from "./customers";
import { archiveEntityToRecycleBin } from "./recycle-bin";
import { recordWhatsAppChatMessage } from "./whatsapp-chat";
import { getBusinessDate } from "../lib/business-day";
import { getSystemPrimaryCurrency, convertCurrency } from "../lib/currency-converter";
import { getSystemAgencyProfile } from "../lib/agency-profile";
import {
  detectLanguageFromCountry,
  detectLanguageFromNationality,
  normalizeVisaLang,
  buildLocalizedVisaWhatsAppMessage,
  type VisaLangCode
} from "../lib/visa-i18n";
import { requireGranularPermission } from "../lib/branch-access";
import { generateVisaCertificatePdf } from "../lib/travel-pdf-generator";

const router = Router();

export function syncJournalEntryForSource({
  sourceType,
  sourceId,
  entryDate,
  description,
  lines,
  referenceNo,
  currency
}: {
  sourceType: string;
  sourceId: number;
  entryDate: string;
  description: string;
  lines: { account_code: string; debit: number; credit: number; description?: string; currency?: string }[];
  referenceNo?: string;
  currency?: string;
}) {
  try {
    const cur = currency || "SAR";
    const existing = db.prepare("SELECT id FROM journal_entries WHERE source_type = ? AND source_id = ?").get(sourceType, sourceId) as any;
    if (existing) {
      updateDoubleEntryJournal(existing.id, entryDate, description, lines, { reference_no: referenceNo, doc_type: sourceType, currency: cur });
      return existing.id;
    } else {
      return createDoubleEntryJournal(entryDate, description, sourceType, sourceId, lines, { reference_no: referenceNo, doc_type: sourceType, currency: cur });
    }
  } catch (err) {
    console.error(`Error syncing journal entry for ${sourceType} #${sourceId}:`, err);
    return null;
  }
}

function isCashOrBankMethod(method: string): boolean {
  const m = String(method || '').trim().toLowerCase();
  return (
    m === 'cash' ||
    m === 'bank' ||
    m === 'bank_transfer' ||
    m === 'pos' ||
    m === 'card' ||
    m === 'cheque' ||
    m === 'wallet' ||
    m.includes('نقدا') ||
    m.includes('نقداً') ||
    m.includes('كاش') ||
    m.includes('صندوق') ||
    m.includes('بنك') ||
    m.includes('تحويل') ||
    m.includes('شبكة') ||
    m.includes('مدى') ||
    m.includes('شيك') ||
    m.includes('محفظة') ||
    m.includes('رصيد')
  );
}

function isBankMethod(method: string): boolean {
  const m = String(method || '').trim().toLowerCase();
  return (
    m === 'bank' ||
    m === 'bank_transfer' ||
    m === 'pos' ||
    m === 'card' ||
    m.includes('بنك') ||
    m.includes('تحويل') ||
    m.includes('شبكة') ||
    m.includes('مدى') ||
    m.includes('شيك')
  );
}

export function buildTravelJournalLines(params: {
  sell: number;
  cost: number;
  custPayMethod: string;
  paid: number;
  suppPayMethod: string;
  sPaid: number;
  custAcc: string;
  suppAcc: string;
  revenueAcc: string;
  expenseAcc: string;
  custCur: string;
  suppCur: string;
  custStmt: string;
  suppStmt: string;
}): any[] {
  const lines: any[] = [];
  const {
    sell, cost, custPayMethod, paid, suppPayMethod, sPaid,
    custAcc, suppAcc, revenueAcc, expenseAcc, custCur, suppCur, custStmt, suppStmt
  } = params;

  // 1. Customer Side
  if (sell > 0) {
    const isCashOrBank = isCashOrBankMethod(custPayMethod);
    if (isCashOrBank) {
      const debitAcc = isBankMethod(custPayMethod) ? '11120' : '11100';
      lines.push(
        { account_code: debitAcc, debit: sell, credit: 0, description: `تحصيل (${isBankMethod(custPayMethod) ? 'بنكي' : 'نقدي'}) - ${custStmt}`, currency: custCur },
        { account_code: revenueAcc, debit: 0, credit: sell, description: custStmt, currency: custCur }
      );
    } else {
      // Credit / آجل
      lines.push(
        { account_code: custAcc, debit: sell, credit: 0, description: custStmt, currency: custCur },
        { account_code: revenueAcc, debit: 0, credit: sell, description: custStmt, currency: custCur }
      );
      if (paid > 0) {
        const debitAcc = isBankMethod(custPayMethod) ? '11120' : '11100';
        lines.push(
          { account_code: debitAcc, debit: paid, credit: 0, description: `سداد جزئي (${isBankMethod(custPayMethod) ? 'بنكي' : 'نقدي'}) - ${custStmt}`, currency: custCur },
          { account_code: custAcc, debit: 0, credit: paid, description: `سداد جزئي من العميل - ${custStmt}`, currency: custCur }
        );
      }
    }
  }

  // 2. Supplier Side
  if (cost > 0) {
    const isSuppCashOrBank = isCashOrBankMethod(suppPayMethod);
    if (isSuppCashOrBank) {
      const creditAcc = isBankMethod(suppPayMethod) ? '11120' : '11100';
      lines.push(
        { account_code: expenseAcc, debit: cost, credit: 0, description: suppStmt, currency: suppCur },
        { account_code: creditAcc, debit: 0, credit: cost, description: `صرف نقدي/بنكي للمورد - ${suppStmt}`, currency: suppCur }
      );
    } else {
      // Credit / آجل
      lines.push(
        { account_code: expenseAcc, debit: cost, credit: 0, description: suppStmt, currency: suppCur },
        { account_code: suppAcc, debit: 0, credit: cost, description: `مستحقات المورد (آجل) - ${suppStmt}`, currency: suppCur }
      );
      if (sPaid > 0) {
        const creditAcc = isBankMethod(suppPayMethod) ? '11120' : '11100';
        lines.push(
          { account_code: suppAcc, debit: sPaid, credit: 0, description: `سداد جزئي للمورد - ${suppStmt}`, currency: suppCur },
          { account_code: creditAcc, debit: 0, credit: sPaid, description: `صرف جزئي للمورد - ${suppStmt}`, currency: suppCur }
        );
      }
    }
  }

  return lines;
}

export function buildHotelJournalLines(params: {
  sell: number;
  cost: number;
  custPayMethod: string;
  suppPayMethod: string;
  isSuppPaidCash: boolean; // Add this
  custAcc: string;
  suppAcc: string;
  revenueAcc: string;
  expenseAcc: string;
  custCur: string;
  suppCur: string;
  custStmt: string;
  suppStmt: string;
}): any[] {
  const lines: any[] = [];
  const {
    sell, cost, custPayMethod, suppPayMethod, isSuppPaidCash,
    custAcc, suppAcc, revenueAcc, expenseAcc, custCur, suppCur, custStmt, suppStmt
  } = params;

  // 1. Customer Side
  if (sell > 0) {
    const isCashOrBank = isCashOrBankMethod(custPayMethod);
    if (isCashOrBank) {
      const debitAcc = isBankMethod(custPayMethod) ? '11120' : '11100';
      lines.push(
        { account_code: debitAcc, debit: sell, credit: 0, description: `تحصيل نقدي/بنكي فوري - ${custStmt}`, currency: custCur },
        { account_code: revenueAcc, debit: 0, credit: sell, description: custStmt, currency: custCur }
      );
    } else {
      // Credit / آجل
      lines.push(
        { account_code: custAcc, debit: sell, credit: 0, description: `حساب العميل (آجل) - ${custStmt}`, currency: custCur },
        { account_code: revenueAcc, debit: 0, credit: sell, description: custStmt, currency: custCur }
      );
    }
  }

  // 2. Supplier Side
  if (cost > 0) {
    if (isSuppPaidCash) { // Use explicit parameter
      const creditAcc = isBankMethod(suppPayMethod) ? '11120' : '11100';
      // Record expense and credit cash/bank, do not touch supplier account
      lines.push(
        { account_code: expenseAcc, debit: cost, credit: 0, description: suppStmt, currency: suppCur },
        { account_code: creditAcc, debit: 0, credit: cost, description: `صرف نقدي/بنكي - حجز فندقي`, currency: suppCur }
      );
    } else {
      // Credit / آجل
      lines.push(
        { account_code: expenseAcc, debit: cost, credit: 0, description: suppStmt, currency: suppCur },
        { account_code: suppAcc, debit: 0, credit: cost, description: `مستحقات المورد (آجل) - ${suppStmt}`, currency: suppCur }
      );
    }
  }

  return lines;
}

// ==========================================
// 1. PASSENGERS MANAGEMENT (المسافرين)
// ==========================================
router.get("/travel/direct-chart-clients", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }

  try {
    try { syncCustomerAccounts(); } catch {}

    const partnerOfficeCodes = new Set<string>(
      (db.prepare("SELECT account_code FROM travel_partner_offices WHERE account_code IS NOT NULL AND TRIM(account_code) != ''").all() as any[])
        .map((r) => String(r.account_code).trim())
    );

    const accounts = db.prepare(`
      SELECT DISTINCT a.id, a.code, a.name, a.parent_code, a.balance
      FROM accounts a
      WHERE COALESCE(a.active, 1) = 1
        AND COALESCE(a.is_parent, 0) = 0
        AND a.code NOT IN ('11200', '11201', '11202')
        AND (
          a.parent_code IN ('11200', '11201')
          OR a.code LIKE '112%'
          OR EXISTS (SELECT 1 FROM account_customers ac WHERE ac.account_id = a.id)
          OR EXISTS (SELECT 1 FROM customers c WHERE c.account_code = a.code AND COALESCE(c.affiliation_type, 'direct') = 'direct')
        )
      ORDER BY a.code ASC, a.name ASC
    `).all() as any[];

    const results: any[] = [];
    const seenCodes = new Set<string>();

    for (const acc of accounts) {
      const code = String(acc.code || "").trim();
      if (!code || seenCodes.has(code)) continue;
      if (partnerOfficeCodes.has(code)) continue;
      seenCodes.add(code);

      let cust = db.prepare(`
        SELECT c.* FROM customers c
        WHERE c.account_code = ?
           OR c.id IN (SELECT customer_id FROM account_customers WHERE account_id = ?)
           OR TRIM(c.name) = TRIM(?)
        ORDER BY CASE WHEN c.account_code = ? THEN 0 ELSE 1 END, c.id DESC
        LIMIT 1
      `).get(code, acc.id, acc.name, code) as any;

      if (cust && (cust.affiliation_type === "agency" || cust.affiliation_type === "indirect")) {
        continue;
      }

      const pax = db.prepare(`
        SELECT name_ar, name_en, passport_number, nationality, phone, email
        FROM travel_passengers
        WHERE (? IS NOT NULL AND customer_id = ?)
           OR TRIM(name_ar) = TRIM(?)
        ORDER BY id DESC
        LIMIT 1
      `).get(cust?.id || null, cust?.id || null, cust?.name || acc.name) as any;

      results.push({
        account_id: acc.id,
        account_code: code,
        account_name: acc.name,
        customer_id: cust?.id || null,
        name_ar: cust?.name || acc.name || "",
        name_en: cust?.name_en || pax?.name_en || "",
        passport_number: cust?.passport_number || pax?.passport_number || "",
        nationality: cust?.nationality || pax?.nationality || "يمني",
        phone: cust?.phone || pax?.phone || "",
        email: cust?.email || pax?.email || "",
        balance: Number(acc.balance || 0)
      });
    }

    res.json(results);
  } catch (err: any) {
    console.error("Error in /travel/direct-chart-clients:", err);
    res.status(500).json({ error: "فشل جلب العملاء من دليل الحسابات" });
  }
});

router.get("/travel/passengers", (req, res) => {
  const { customer_id, search, visa_type, travel_status, as_of_date } = req.query;

  let sql = `
    SELECT p.*, c.name as customer_name, c.customer_type, c.phone as customer_phone
    FROM travel_passengers p
    LEFT JOIN customers c ON c.id = p.customer_id
    WHERE 1=1
  `;
  const params: any[] = [];

  if (customer_id) {
    sql += ` AND p.customer_id = ?`;
    params.push(customer_id);
  }
  if (visa_type) {
    sql += ` AND p.visa_type = ?`;
    params.push(visa_type);
  }
  if (travel_status) {
    sql += ` AND p.travel_status = ?`;
    params.push(travel_status);
  }
  if (search) {
    sql += ` AND (p.name_ar LIKE ? OR p.name_en LIKE ? OR p.passport_number LIKE ? OR p.phone LIKE ? OR p.visa_type LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s, s, s);
  }

  sql += ` ORDER BY p.id DESC`;
  const rows = db.prepare(sql).all(...params) as any[];

  // Dynamic calculations for Umrah / Visa monitoring based on travel_date and duration
  const refDate = as_of_date ? new Date(String(as_of_date)) : new Date();
  const todayStr = refDate.toISOString().slice(0, 10);

  const enhancedRows = rows.map((p) => {
    let expectedExit = p.expected_exit_date;
    let remainingDays = p.remaining_days;
    let daysSpent = 0;

    if (p.travel_date && p.program_duration_days) {
      const travelDateObj = new Date(p.travel_date);
      if (!isNaN(travelDateObj.getTime())) {
        const exitObj = new Date(travelDateObj);
        exitObj.setDate(exitObj.getDate() + Number(p.program_duration_days));
        expectedExit = exitObj.toISOString().slice(0, 10);

        const diffTime = exitObj.getTime() - refDate.getTime();
        remainingDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        const spentTime = refDate.getTime() - travelDateObj.getTime();
        daysSpent = Math.max(0, Math.floor(spentTime / (1000 * 60 * 60 * 24)));
      }
    }

    return {
      ...p,
      expected_exit_date: expectedExit || p.expected_exit_date || "",
      remaining_days: remainingDays !== undefined ? remainingDays : (p.remaining_days ?? null),
      days_spent: daysSpent,
      as_of_date: todayStr
    };
  });

  res.json(enhancedRows);
});

function resolveCustomerId(
  customerIdInput: any,
  directAccountCodeInput?: any,
  fallbackDetails?: {
    name_ar?: string;
    name_en?: string;
    phone?: string;
    email?: string;
    passport_number?: string;
    nationality?: string;
  }
): number | null {
  try {
    if (customerIdInput) {
      const numId = Number(customerIdInput);
      if (!isNaN(numId) && numId > 0) {
        const directCust = db.prepare("SELECT id FROM customers WHERE id = ?").get(numId) as { id: number } | undefined;
        if (directCust) {
          return directCust.id;
        }

        const acc = db.prepare("SELECT id, name, code FROM accounts WHERE id = ?").get(numId) as any;
        if (acc) {
          const existingCust = db.prepare("SELECT id FROM customers WHERE account_code = ? OR TRIM(name) = TRIM(?)").get(acc.code, acc.name) as { id: number } | undefined;
          if (existingCust) {
            return existingCust.id;
          }
          const ins = db.prepare(
            "INSERT INTO customers (name, name_en, phone, email, passport_number, nationality, affiliation_type, account_code) VALUES (?, ?, ?, ?, ?, ?, 'direct', ?)"
          ).run(
            acc.name || fallbackDetails?.name_ar || `عميل ${acc.code || numId}`,
            fallbackDetails?.name_en || null,
            fallbackDetails?.phone || null,
            fallbackDetails?.email || null,
            fallbackDetails?.passport_number || null,
            fallbackDetails?.nationality || null,
            acc.code || null
          );
          return Number(ins.lastInsertRowid);
        }
      }
    }

    const accCode = String(directAccountCodeInput || "").trim();
    if (accCode) {
      const acc = db.prepare("SELECT id, name, code FROM accounts WHERE code = ?").get(accCode) as any;
      if (acc) {
        const existingCust = db.prepare(
          "SELECT id FROM customers WHERE account_code = ? OR id IN (SELECT customer_id FROM account_customers WHERE account_id = ?) OR TRIM(name) = TRIM(?)"
        ).get(acc.code, acc.id, acc.name) as { id: number } | undefined;

        if (existingCust) {
          // Enrich empty fields on customer profile cleanly without overwriting existing values
          db.prepare(`
            UPDATE customers SET
              name_en = COALESCE(NULLIF(TRIM(name_en), ''), ?),
              phone = COALESCE(NULLIF(TRIM(phone), ''), ?),
              email = COALESCE(NULLIF(TRIM(email), ''), ?),
              passport_number = COALESCE(NULLIF(TRIM(passport_number), ''), ?),
              nationality = COALESCE(NULLIF(TRIM(nationality), ''), ?)
            WHERE id = ?
          `).run(
            fallbackDetails?.name_en || null,
            fallbackDetails?.phone || null,
            fallbackDetails?.email || null,
            fallbackDetails?.passport_number || null,
            fallbackDetails?.nationality || null,
            existingCust.id
          );
          return existingCust.id;
        }

        const ins = db.prepare(
          "INSERT INTO customers (customer_number, name, name_en, phone, email, passport_number, nationality, customer_type, affiliation_type, account_code) VALUES (?, ?, ?, ?, ?, ?, ?, 'individual', 'direct', ?)"
        ).run(
          `CUST-${Date.now().toString().slice(-5)}`,
          fallbackDetails?.name_ar || acc.name || `عميل ${acc.code}`,
          fallbackDetails?.name_en || null,
          fallbackDetails?.phone || null,
          fallbackDetails?.email || null,
          fallbackDetails?.passport_number || null,
          fallbackDetails?.nationality || null,
          acc.code
        );
        return Number(ins.lastInsertRowid);
      }
    }
  } catch (e) {
    return null;
  }
  return null;
}

router.post("/travel/passengers", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_travel_customers", "ليس لديك صلاحية إضافة المسافرين")) return;

  try {
    const {
      customer_id, direct_account_code, direct_customer_id,
      name_ar, name_en, title, dob, gender, nationality,
      passport_number, passport_issue_date, passport_expiry_date,
      passport_issue_place, passport_type, national_id, phone, email, special_notes,
      visa_type, travel_date, program_duration_days, expected_exit_date, remaining_days, travel_status
    } = req.body;

    let finalNameAr = (name_ar || name_en || "").trim();
    let finalNameEn = (name_en || name_ar || "").trim();

    if (!finalNameAr) {
      res.status(400).json({ error: "اسم المسافر مطلوب (بالعربي أو بالإنجليزي)" });
      return;
    }

    const validCustomerId = resolveCustomerId(
      customer_id || direct_customer_id,
      direct_account_code,
      { name_ar: finalNameAr, name_en: finalNameEn, phone, email, passport_number, nationality }
    );

    let finalProgDays = program_duration_days ? Number(program_duration_days) : 90;
    if (isNaN(finalProgDays) || finalProgDays <= 0) finalProgDays = 90;

    let finalExpectedExit = expected_exit_date || null;
    let finalRemainingDays: number | null = null;
    if (remaining_days !== undefined && remaining_days !== null && remaining_days !== "") {
      const parsed = Number(remaining_days);
      if (!isNaN(parsed)) finalRemainingDays = parsed;
    }

    if (travel_date && finalProgDays) {
      const tDate = new Date(travel_date);
      if (!isNaN(tDate.getTime())) {
        const exitDate = new Date(tDate);
        exitDate.setDate(exitDate.getDate() + finalProgDays);
        finalExpectedExit = exitDate.toISOString().slice(0, 10);

        const today = new Date();
        finalRemainingDays = Math.ceil((exitDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      }
    }

    const stmt = db.prepare(`
      INSERT INTO travel_passengers (
        customer_id, name_ar, name_en, title, dob, gender, nationality,
        passport_number, passport_issue_date, passport_expiry_date,
        passport_issue_place, passport_type, national_id, phone, email, special_notes,
        visa_type, travel_date, program_duration_days, expected_exit_date, remaining_days, travel_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let info: any;
    try {
      info = stmt.run(
        validCustomerId, finalNameAr, finalNameEn, title || 'Mr', dob || null, gender || null, nationality || null,
        passport_number || null, passport_issue_date || null, passport_expiry_date || null,
        passport_issue_place || null, passport_type || 'عادي', national_id || null, phone || null, email || null, special_notes || null,
        visa_type || 'تأشيرة عمره', travel_date || null, finalProgDays,
        finalExpectedExit, finalRemainingDays, travel_status || 'داخل مكة'
      );
    } catch (runErr: any) {
      console.warn("Retrying passenger insert with null customer_id due to:", runErr?.message);
      info = stmt.run(
        null, finalNameAr, finalNameEn, title || 'Mr', dob || null, gender || null, nationality || null,
        passport_number || null, passport_issue_date || null, passport_expiry_date || null,
        passport_issue_place || null, passport_type || 'عادي', national_id || null, phone || null, email || null, special_notes || null,
        visa_type || 'تأشيرة عمره', travel_date || null, finalProgDays,
        finalExpectedExit, finalRemainingDays, travel_status || 'داخل مكة'
      );
    }

    const newPax = db.prepare(`
      SELECT p.*, c.name as customer_name
      FROM travel_passengers p
      LEFT JOIN customers c ON c.id = p.customer_id
      WHERE p.id = ?
    `).get(info.lastInsertRowid);

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: "إضافة مسافر جديد",
      actionType: "create",
      entityType: "passenger",
      entityId: Number(info.lastInsertRowid),
      details: `إضافة المسافر: ${finalNameAr} (${finalNameEn}) - نوع التأشيرة: ${visa_type || 'عمرة'} - جواز: ${passport_number || 'بدون'}`,
      newData: newPax
    });

    // Auto-apply WhatsApp Automation settings seamlessly in background
    try {
      const host = `${req.protocol}://${req.get("host")}`;
      applyPassengerWhatsAppAutomation(newPax, host).catch((err) => {
        console.warn("Auto-applying WhatsApp automation error:", err);
      });
    } catch (e) {}

    res.status(201).json(newPax);
  } catch (err: any) {
    console.error("Error creating passenger:", err);
    res.status(500).json({ error: "فشل حفظ بيانات المسافر: " + (err.message || "") });
  }
});

router.post("/travel/passengers/bulk-import", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_travel_customers", "ليس لديك صلاحية استيراد المسافرين")) return;

  const { passengers = [], customer_id } = req.body;
  if (!Array.isArray(passengers) || passengers.length === 0) {
    res.status(400).json({ error: "قائمة المسافرين فارغة" });
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO travel_passengers (
      customer_id, name_ar, name_en, title, dob, gender, nationality,
      passport_number, passport_issue_date, passport_expiry_date,
      passport_issue_place, passport_type, national_id, phone, email, special_notes,
      visa_type, travel_date, program_duration_days, expected_exit_date, remaining_days, travel_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let insertedCount = 0;
  const errors: string[] = [];

  const runImport = db.transaction(() => {
    for (const p of passengers) {
      if (!p.name_ar && !p.name_en) {
        errors.push(`تم تخطي سجل بدون اسم: جواز ${p.passport_number || 'بدون'}`);
        continue;
      }

      const name_ar = (p.name_ar || p.name_en || "").trim();
      const name_en = (p.name_en || p.name_ar || "").trim();
      const progDays = p.program_duration_days ? Number(p.program_duration_days) : 90;
      const travelDate = p.travel_date || null;
      const validCid = resolveCustomerId(p.customer_id || customer_id);

      let expectedExit = p.expected_exit_date || null;
      let remainingDays = p.remaining_days !== undefined && p.remaining_days !== null && p.remaining_days !== "" ? Number(p.remaining_days) : null;

      if (travelDate && progDays) {
        const tDate = new Date(travelDate);
        if (!isNaN(tDate.getTime())) {
          const eDate = new Date(tDate);
          eDate.setDate(eDate.getDate() + progDays);
          expectedExit = eDate.toISOString().slice(0, 10);
          const diffTime = eDate.getTime() - Date.now();
          remainingDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        }
      }

      try {
        stmt.run(
          validCid,
          name_ar,
          name_en,
          p.title || 'Mr',
          p.dob || null,
          p.gender || 'ذكر',
          p.nationality || 'يمني',
          p.passport_number || null,
          p.passport_issue_date || null,
          p.passport_expiry_date || null,
          p.passport_issue_place || null,
          p.passport_type || 'عادي',
          p.national_id || null,
          p.phone || null,
          p.email || null,
          p.special_notes || null,
          p.visa_type || 'تأشيرة عمره',
          travelDate,
          isNaN(progDays) ? 90 : progDays,
          expectedExit,
          remainingDays,
          p.travel_status || 'داخل مكة'
        );
      } catch (importErr: any) {
        stmt.run(
          null,
          name_ar,
          name_en,
          p.title || 'Mr',
          p.dob || null,
          p.gender || 'ذكر',
          p.nationality || 'يمني',
          p.passport_number || null,
          p.passport_issue_date || null,
          p.passport_expiry_date || null,
          p.passport_issue_place || null,
          p.passport_type || 'عادي',
          p.national_id || null,
          p.phone || null,
          p.email || null,
          p.special_notes || null,
          p.visa_type || 'تأشيرة عمره',
          travelDate,
          isNaN(progDays) ? 90 : progDays,
          expectedExit,
          remainingDays,
          p.travel_status || 'داخل مكة'
        );
      }
      insertedCount++;
    }
  });

  try {
    runImport();
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: "استيراد مسافرين من إكسل",
      actionType: "create",
      entityType: "passenger",
      details: `تم استيراد ${insertedCount} مسافر بنجاح من ملف إكسل`
    });

    // Auto-apply WhatsApp automation and PDF generation for newly imported passengers
    try {
      const host = `${req.protocol}://${req.get("host")}`;
      const recentImported = db.prepare("SELECT * FROM travel_passengers ORDER BY id DESC LIMIT ?").all(insertedCount) as any[];
      if (recentImported && recentImported.length > 0) {
        for (const pax of recentImported) {
          applyPassengerWhatsAppAutomation(pax, host).catch((err) => {
            console.warn("Auto-applying WhatsApp on imported pax error:", err);
          });
        }
      }
    } catch (autoErr) {
      console.warn("Bulk import WhatsApp auto-trigger error:", autoErr);
    }

    res.json({ success: true, count: insertedCount, errors });
  } catch (err: any) {
    console.error("Error in bulk import:", err);
    res.status(500).json({ error: "فشل استيراد البيانات: " + (err.message || "") });
  }
});

router.put("/travel/passengers/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_travel_customers", "ليس لديك صلاحية تعديل بيانات المسافرين")) return;

  try {
    const oldPax = db.prepare("SELECT * FROM travel_passengers WHERE id = ?").get(req.params.id);

    const {
      customer_id, direct_account_code, direct_customer_id,
      name_ar, name_en, title, dob, gender, nationality,
      passport_number, passport_issue_date, passport_expiry_date,
      passport_issue_place, passport_type, national_id, phone, email, special_notes,
      visa_type, travel_date, program_duration_days, expected_exit_date, remaining_days, travel_status
    } = req.body;

    let finalNameAr = (name_ar || name_en || "").trim();
    let finalNameEn = (name_en || name_ar || "").trim();

    if (!finalNameAr) {
      res.status(400).json({ error: "اسم المسافر مطلوب" });
      return;
    }

    const validCustomerId = resolveCustomerId(
      customer_id || direct_customer_id,
      direct_account_code,
      { name_ar: finalNameAr, name_en: finalNameEn, phone, email, passport_number, nationality }
    );

    let finalProgDays = program_duration_days ? Number(program_duration_days) : 90;
    if (isNaN(finalProgDays) || finalProgDays <= 0) finalProgDays = 90;

    let finalExpectedExit = expected_exit_date || null;
    let finalRemainingDays: number | null = null;
    if (remaining_days !== undefined && remaining_days !== null && remaining_days !== "") {
      const parsed = Number(remaining_days);
      if (!isNaN(parsed)) finalRemainingDays = parsed;
    }

    if (travel_date && finalProgDays) {
      const tDate = new Date(travel_date);
      if (!isNaN(tDate.getTime())) {
        const exitDate = new Date(tDate);
        exitDate.setDate(exitDate.getDate() + finalProgDays);
        finalExpectedExit = exitDate.toISOString().slice(0, 10);

        const today = new Date();
        finalRemainingDays = Math.ceil((exitDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      }
    }

    try {
      db.prepare(`
        UPDATE travel_passengers SET
          customer_id = ?, name_ar = ?, name_en = ?, title = ?, dob = ?, gender = ?, nationality = ?,
          passport_number = ?, passport_issue_date = ?, passport_expiry_date = ?,
          passport_issue_place = ?, passport_type = ?, national_id = ?, phone = ?, email = ?, special_notes = ?,
          visa_type = ?, travel_date = ?, program_duration_days = ?, expected_exit_date = ?, remaining_days = ?, travel_status = ?
        WHERE id = ?
      `).run(
        validCustomerId, finalNameAr, finalNameEn, title || 'Mr', dob || null, gender || null, nationality || null,
        passport_number || null, passport_issue_date || null, passport_expiry_date || null,
        passport_issue_place || null, passport_type || 'عادي', national_id || null, phone || null, email || null, special_notes || null,
        visa_type || 'تأشيرة عمره', travel_date || null, finalProgDays,
        finalExpectedExit, finalRemainingDays, travel_status || 'داخل مكة',
        req.params.id
      );
    } catch (updateErr: any) {
      console.warn("Retrying passenger update with null customer_id due to:", updateErr?.message);
      db.prepare(`
        UPDATE travel_passengers SET
          customer_id = NULL, name_ar = ?, name_en = ?, title = ?, dob = ?, gender = ?, nationality = ?,
          passport_number = ?, passport_issue_date = ?, passport_expiry_date = ?,
          passport_issue_place = ?, passport_type = ?, national_id = ?, phone = ?, email = ?, special_notes = ?,
          visa_type = ?, travel_date = ?, program_duration_days = ?, expected_exit_date = ?, remaining_days = ?, travel_status = ?
        WHERE id = ?
      `).run(
        finalNameAr, finalNameEn, title || 'Mr', dob || null, gender || null, nationality || null,
        passport_number || null, passport_issue_date || null, passport_expiry_date || null,
        passport_issue_place || null, passport_type || 'عادي', national_id || null, phone || null, email || null, special_notes || null,
        visa_type || 'تأشيرة عمره', travel_date || null, finalProgDays,
        finalExpectedExit, finalRemainingDays, travel_status || 'داخل مكة',
        req.params.id
      );
    }

    const updatedPax = db.prepare(`
      SELECT p.*, c.name as customer_name
      FROM travel_passengers p
      LEFT JOIN customers c ON c.id = p.customer_id
      WHERE p.id = ?
    `).get(req.params.id);

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: "تعديل بيانات مسافر",
      actionType: "update",
      entityType: "passenger",
      entityId: Number(req.params.id),
      details: `تعديل بيانات المسافر: ${finalNameAr}`,
      oldData: oldPax,
      newData: updatedPax
    });

    res.json(updatedPax);
  } catch (err: any) {
    console.error("Error updating passenger:", err);
    res.status(500).json({ error: "فشل تعديل بيانات المسافر: " + (err.message || "") });
  }
});

router.delete("/travel/passengers/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_travel_customers", "ليس لديك صلاحية حذف بيانات المسافرين")) return;

  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : (typeof req.query?.reason === "string" ? req.query.reason : undefined);
    const archived = archiveEntityToRecycleBin({
      entityType: "passenger",
      entityId: Number(req.params.id),
      userId: user.id,
      userName: user.name || user.username,
      reason,
    });
    res.json({
      ok: true,
      recycle_bin_id: archived.recycleBinId,
      expires_at: archived.expiresAt,
      message: "تم نقل المسافر إلى سلة المحذوفات بنجاح ويمكنك التراجع",
    });
  } catch (err: any) {
    res.status(err?.message?.includes("غير موجود") ? 404 : 400).json({ error: err?.message || "تعذر حذف المسافر" });
  }
});

// ==========================================
// 1.1 WHATSAPP DESKTOP & PASSENGER DOCUMENTS
// ==========================================

// Render standalone official A4 Document Card for a passenger (accessible via direct WhatsApp link or printable)
router.get("/travel/passengers/:id/document-card", (req, res) => {
  try {
    const pax = db.prepare(`
      SELECT p.*, c.name as customer_name, c.phone as customer_phone
      FROM travel_passengers p
      LEFT JOIN customers c ON c.id = p.customer_id
      WHERE p.id = ?
    `).get(req.params.id) as any;

    if (!pax) {
      res.status(404).send(`
        <!DOCTYPE html>
        <html dir="rtl" lang="ar">
        <head><meta charset="utf-8"><title>الوثيقة غير موجودة</title></head>
        <body style="font-family: sans-serif; text-align: center; padding: 50px;">
          <h2>⚠️ لم يتم العثور على وثيقة المسافر المطلوبة في النظام</h2>
        </body>
        </html>
      `);
      return;
    }

    const nameAr = pax.name_ar || pax.name_en || "مسافر";
    const nameEn = pax.name_en || "";
    const passportNo = pax.passport_number || "---";
    const visaType = pax.visa_type || "تأشيرة عمره";
    const remainingDays = pax.remaining_days !== null && pax.remaining_days !== undefined ? `${pax.remaining_days} يوم` : "مستمر";
    const issueDate = pax.passport_issue_date || "---";
    const expiryDate = pax.passport_expiry_date || "---";
    const entryDate = pax.travel_date || "---";
    const exitDate = pax.expected_exit_date || "---";
    const duration = pax.program_duration_days || 90;
    const nationality = pax.nationality || "يمني";
    const customer = pax.customer_name || "وكالة سفر معتمدة";

    const html = `
      <!DOCTYPE html>
      <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>بطاقة المسافر والجواز - ${nameAr}</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Cairo", sans-serif; background: #f1f5f9; color: #0f172a; padding: 24px; }
          .container { max-width: 800px; margin: 0 auto; background: #fff; border-radius: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); overflow: hidden; border: 1px solid #e2e8f0; }
          .header { background: linear-gradient(135deg, #065f46 0%, #047857 100%); color: #fff; padding: 24px 32px; display: flex; justify-content: space-between; align-items: center; }
          .header h1 { font-size: 20px; font-weight: 800; margin-bottom: 4px; }
          .header p { font-size: 13px; opacity: 0.9; }
          .badge { background: rgba(255,255,255,0.2); border: 1px solid rgba(255,255,255,0.3); padding: 4px 12px; border-radius: 9999px; font-size: 12px; font-weight: bold; }
          .body { padding: 32px; }
          .top-row { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 24px; padding-bottom: 20px; border-bottom: 2px dashed #cbd5e1; }
          .pax-names h2 { font-size: 22px; color: #065f46; font-weight: 800; }
          .pax-names h3 { font-size: 15px; color: #64748b; font-weight: 600; margin-top: 4px; text-transform: uppercase; }
          .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; margin-bottom: 24px; }
          .cell { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; }
          .cell-label { font-size: 11px; color: #64748b; font-weight: 600; margin-bottom: 4px; text-transform: uppercase; }
          .cell-val { font-size: 14px; font-weight: 700; color: #0f172a; }
          .status-box { background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 16px; margin-bottom: 24px; text-align: center; }
          .status-box .title { font-size: 13px; color: #065f46; font-weight: 700; }
          .status-box .val { font-size: 20px; font-weight: 900; color: #047857; margin-top: 4px; }
          .footer { background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 16px 32px; display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: #64748b; }
          .btn-print { background: #047857; color: #fff; border: none; padding: 10px 20px; border-radius: 6px; font-weight: bold; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; font-size: 14px; text-decoration: none; }
          .btn-print:hover { background: #065f46; }
          @media print {
            body { background: #fff; padding: 0; }
            .container { box-shadow: none; border: 1px solid #ccc; max-width: 100%; }
            .no-print { display: none !important; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <div>
              <h1>بطاقة المسافر والجواز الرسمية المعتمدة</h1>
              <p>OmniFly Pro — نظام إدارة ومتابعة المسافرين والتأشيرات</p>
            </div>
            <div class="badge">وثيقة معتمدة وموثقة</div>
          </div>
          <div class="body">
            <div class="top-row">
              <div class="pax-names">
                <h2>${nameAr}</h2>
                <h3>${nameEn}</h3>
                <p style="margin-top: 6px; font-size: 13px; color: #475569;">العميل / الوكيل: <strong>${customer}</strong></p>
              </div>
              <div style="text-align: left;">
                <div style="font-family: monospace; font-size: 18px; font-weight: 900; color: #0f172a; letter-spacing: 2px;">${passportNo}</div>
                <div style="font-size: 11px; color: #64748b;">رقم وثيقة الجواز</div>
              </div>
            </div>

            <div class="status-box">
              <div class="title">حالة التأشيرة ومتابعة الإقامة والمغادرة</div>
              <div class="val">المتبقي على الخروج: ${remainingDays}</div>
              <div style="font-size: 12px; color: #065f46; margin-top: 4px;">تاريخ الدخول: ${entryDate} | تاريخ الخروج المتوقع: ${exitDate}</div>
            </div>

            <div class="grid">
              <div class="cell">
                <div class="cell-label">نوع المعاملة / التأشيرة</div>
                <div class="cell-val">${visaType}</div>
              </div>
              <div class="cell">
                <div class="cell-label">مدة البرنامج المصرح</div>
                <div class="cell-val">${duration} يوم</div>
              </div>
              <div class="cell">
                <div class="cell-label">الجنسية</div>
                <div class="cell-val">${nationality}</div>
              </div>
              <div class="cell">
                <div class="cell-label">رقم الهاتف / الواتساب</div>
                <div class="cell-val" dir="ltr" style="text-align: right;">${pax.phone || "---"}</div>
              </div>
              <div class="cell">
                <div class="cell-label">تاريخ إصدار الجواز</div>
                <div class="cell-val">${issueDate}</div>
              </div>
              <div class="cell">
                <div class="cell-label">تاريخ انتهاء الجواز</div>
                <div class="cell-val">${expiryDate}</div>
              </div>
            </div>

            <div style="font-size: 11px; color: #94a3b8; line-height: 1.6; border-top: 1px solid #f1f5f9; padding-top: 12px;">
              * هذه الوثيقة صادرة ومعتمدة آلياً من نظام OmniFly Pro لإدارة السفريات ومتابعة تفويج المعتمرين.
            </div>
          </div>
          <div class="footer no-print">
            <div>تاريخ الطباعة: ${new Date().toLocaleDateString('ar-SA')}</div>
            <button class="btn-print" onclick="window.print()">🖨️ طباعة المستند / حفظ كـ PDF</button>
          </div>
        </div>
      </body>
      </html>
    `;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  } catch (err: any) {
    res.status(500).send("خطأ في توليد المستند: " + err.message);
  }
});

// Single WhatsApp Desktop message/document dispatch endpoint
router.post("/travel/whatsapp-desktop/dispatch", (req, res) => {
  const {
    passenger_id,
    recipient_phone,
    recipient_name,
    message_body,
    document_url,
    delivery_mode = "desktop_protocol"
  } = req.body;

  let cleanPhone = (recipient_phone || "").replace(/\D/g, "");
  if (cleanPhone.startsWith("0")) cleanPhone = "966" + cleanPhone.slice(1);
  else if (cleanPhone.length === 9) cleanPhone = "966" + cleanPhone;

  const desktop_uri = `whatsapp://send?phone=${cleanPhone}&text=${encodeURIComponent(message_body || "")}`;

  try {
    const info = db.prepare(`
      INSERT INTO travel_notifications (
        channel, recipient, message_body, passenger_name, entity_type, entity_id, status, title
      ) VALUES ('whatsapp_desktop', ?, ?, ?, 'passenger', ?, 'sent', 'إشعار واتساب لسطح المكتب')
    `).run(cleanPhone, message_body, recipient_name || "مسافر", passenger_id || null);

    res.json({
      success: true,
      id: info.lastInsertRowid,
      desktop_uri,
      clean_phone: cleanPhone,
      document_url: document_url || null,
      delivery_mode,
      status: "dispatched",
      timestamp: new Date().toISOString()
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Batch WhatsApp Desktop queueing and logging endpoint
router.post("/travel/whatsapp-desktop/batch-queue", (req, res) => {
  const { items, agency_sender } = req.body;

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: "قائمة المسافرين فارغة" });
    return;
  }

  const results: any[] = [];
  const stmt = db.prepare(`
    INSERT INTO travel_notifications (
      channel, recipient, message_body, passenger_name, entity_type, entity_id, status, title
    ) VALUES ('whatsapp_desktop', ?, ?, ?, 'passenger', ?, 'sent', 'إشعار واتساب لسطح المكتب - أتمتة خلفية')
  `);

  const runBatch = db.transaction((list: any[]) => {
    for (const item of list) {
      let cleanPhone = (item.phone || "").replace(/\D/g, "");
      if (cleanPhone.startsWith("0")) cleanPhone = "966" + cleanPhone.slice(1);
      else if (cleanPhone.length === 9) cleanPhone = "966" + cleanPhone;

      const desktop_uri = `whatsapp://send?phone=${cleanPhone}&text=${encodeURIComponent(item.message || "")}`;
      const info = stmt.run(cleanPhone, item.message, item.passenger_name || "مسافر", item.passenger_id || null);

      results.push({
        id: info.lastInsertRowid,
        passenger_id: item.passenger_id,
        passenger_name: item.passenger_name,
        clean_phone: cleanPhone,
        desktop_uri,
        status: "queued"
      });
    }
  });

  try {
    runBatch(items);
    res.json({
      success: true,
      count: results.length,
      items: results,
      agency_sender
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Fetch recent WhatsApp Desktop dispatch logs
router.get("/travel/whatsapp-desktop/logs", (_req, res) => {
  try {
    const logs = db.prepare(`
      SELECT * FROM travel_notifications 
      WHERE channel IN ('whatsapp_desktop', 'whatsapp')
      ORDER BY id DESC LIMIT 50
    `).all();
    res.json(logs);
  } catch (err: any) {
    res.json([]);
  }
});

// ==========================================
router.get("/travel/bookings", (req, res) => {
  const { customer_id, status, service_type, search } = req.query;
  let sql = `
    SELECT b.*, c.name as customer_name, c.phone as customer_phone,
           p.name_ar as passenger_name_ar, p.name_en as passenger_name_en, p.passport_number
    FROM travel_bookings b
    LEFT JOIN customers c ON c.id = b.customer_id
    LEFT JOIN travel_passengers p ON p.id = b.passenger_id
    WHERE 1=1
  `;
  const params: any[] = [];

  if (customer_id) { sql += ` AND b.customer_id = ?`; params.push(customer_id); }
  if (status) { sql += ` AND b.status = ?`; params.push(status); }
  if (service_type) { sql += ` AND b.service_type = ?`; params.push(service_type); }
  if (search) {
    sql += ` AND (b.booking_number LIKE ? OR b.ticket_number LIKE ? OR b.pnr LIKE ? OR c.name LIKE ? OR p.name_ar LIKE ? OR p.name_en LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s, s, s, s);
  }

  sql += ` ORDER BY b.id DESC`;
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.post("/travel/bookings", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_flights", "ليس لديك صلاحية إصدار أو إضافة حجوزات الطيران")) return;

  const {
    booking_number, service_type, customer_id, passenger_id, airline_id, airline_name, airline_supplier, flight_number,
    origin_city, origin_airport_code, destination_city, destination_airport_code, routing_details,
    departure_date, departure_time, return_date, arrival_date, arrival_time, travel_class, fare_basis,
    baggage_weight, baggage_pieces, ticket_price, taxes, service_fee, discount, commission,
    ticket_number, pnr, status, flight_status, issue_date, issue_time, cost_price, selling_price,
    payment_status, payment_method, supplier_id, supplier_name, notes, missing_docs,
    customer_currency, supplier_currency, customer_statement, supplier_statement, supplier_payment_method
  } = req.body;

  // RULE 41: Prevent issuing a ticket without customer
  if (!customer_id) {
    res.status(400).json({ error: "قواعد العمل: يمنع منعاً باتاً إصدار التذكرة أو تسجيل الحجز بدون تحديد العميل" });
    return;
  }

  const cost = Number(cost_price || 0);
  const sell = Number(selling_price || 0);

  // RULE 41: Prevent selling below cost unless authorized
  if (sell < cost && user.role !== 'admin' && user.role !== 'developer') {
    const settings: any = db.prepare("SELECT allow_selling_below_cost FROM travel_system_settings WHERE id = 1").get();
    if (!settings || !settings.allow_selling_below_cost) {
      res.status(400).json({ error: `قواعد العمل: يمنع بيع التذكرة بأقل من التكلفة (سعر البيع: ${sell} < التكلفة: ${cost}) إلا بصلاحية خاصة من الإدارة` });
      return;
    }
  }

  const comm = Number(commission || (sell - cost));
  const prof = sell - cost;
  const num = booking_number || `BK-${Date.now().toString().slice(-6)}`;
  const custPayMethod = payment_method || 'cash';
  const suppPayMethod = supplier_payment_method || custPayMethod || 'credit';
  const custCur = customer_currency || 'SAR';
  const suppCur = supplier_currency || 'SAR';

  const custInfo = customer_id ? db.prepare("SELECT id, name, affiliation_type, office_id, office_name, account_code FROM customers WHERE id = ?").get(customer_id) as any : null;
  const isAgencyCust = custInfo?.affiliation_type === 'agency';

  let custStmt = customer_statement;
  if (!custStmt) {
    if (isAgencyCust) {
      custStmt = `قيمة تذكرة طيران PNR: ${pnr || ''} رقم: ${ticket_number || num} - عميل: ${custInfo.name} (${custInfo.office_name || 'مكتب وسيط'})`;
    } else {
      custStmt = `قيمة تذكرة طيران PNR: ${pnr || ''} رقم: ${ticket_number || num}`;
    }
  } else if (isAgencyCust && !custStmt.includes(custInfo.name)) {
    custStmt = `${custStmt} - عميل: ${custInfo.name} (${custInfo.office_name || 'مكتب وسيط'})`;
  }
  const suppStmt = supplier_statement || `تكلفة تذكرة طيران PNR: ${pnr || ''} رقم: ${ticket_number || num}`;

  const resolvedFlightStatus = flight_status || (status === "cancelled" ? "ملغاة" : status === "pending_issue" ? "بانتظار التأكيد" : "مؤكدة");

  const stmt = db.prepare(`
    INSERT INTO travel_bookings (
      booking_number, service_type, customer_id, passenger_id, airline_id, airline_name, airline_supplier, flight_number,
      origin_city, origin_airport_code, destination_city, destination_airport_code, routing_details,
      departure_date, departure_time, return_date, arrival_date, arrival_time, travel_class, fare_basis,
      baggage_weight, baggage_pieces, ticket_price, taxes, service_fee, discount, commission, profit,
      ticket_number, pnr, status, flight_status, issue_date, issue_time, cost_price, selling_price,
      payment_status, payment_method, issued_by_user_id, issued_by_user_name, branch_id,
      user_id, user_name, supplier_id, supplier_name, notes, missing_docs,
      customer_currency, supplier_currency, customer_statement, supplier_statement, supplier_payment_method
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    num, service_type || 'flight', customer_id || null, passenger_id || null, airline_id || null,
    airline_name || airline_supplier || null, airline_supplier || airline_name || null, flight_number || null,
    origin_city || null, origin_airport_code || null, destination_city || null, destination_airport_code || null,
    routing_details || `${origin_city || ''} -> ${destination_city || ''}`,
    departure_date || null, departure_time || null, return_date || null, arrival_date || null, arrival_time || null,
    travel_class || 'اقتصادية', fare_basis || null, Number(baggage_weight || 30), Number(baggage_pieces || 1),
    Number(ticket_price || 0), Number(taxes || 0), Number(service_fee || 0), Number(discount || 0), comm, prof,
    ticket_number || null, pnr || null, status || 'confirmed', resolvedFlightStatus, issue_date || getBusinessDate("travel"),
    issue_time || new Date().toLocaleTimeString('ar-EG'), cost, sell, 
    payment_status || (custPayMethod === 'credit' ? 'unpaid' : 'paid'), custPayMethod,
    user.id, user.name, user.id, user.name, supplier_id || null, supplier_name || null, notes || null, missing_docs || null,
    custCur, suppCur, custStmt, suppStmt, suppPayMethod
  );

  const newBooking = db.prepare(`
    SELECT b.*, c.name as customer_name, p.name_ar as passenger_name_ar
    FROM travel_bookings b
    LEFT JOIN customers c ON c.id = b.customer_id
    LEFT JOIN travel_passengers p ON p.id = b.passenger_id
    WHERE b.id = ?
  `).get(info.lastInsertRowid);

  // Financial accounting double entry journal
  try {
    const entryDate = issue_date || getBusinessDate("travel");
    let desc = `قيد حجز وإصدار تذكرة طيران PNR: ${pnr || ''} رقم: ${ticket_number || num}`;
    if (isAgencyCust && custInfo) {
      desc += ` - عميل: ${custInfo.name} (مكتب: ${custInfo.office_name || 'مكتب وسيط'})`;
    }
    const custAcc = getCustomerAccountCode(customer_id);
    const suppAcc = getSupplierAccountCode(supplier_id);
    const lines = buildTravelJournalLines({
      sell, cost, custPayMethod, paid: Number(req.body.paid_amount || 0),
      suppPayMethod, sPaid: Number(req.body.supplier_paid_amount || 0),
      custAcc, suppAcc, revenueAcc: "41001", expenseAcc: "51000",
      custCur, suppCur, custStmt, suppStmt
    });

    if (lines.length > 0) {
      syncJournalEntryForSource({
        sourceType: "booking",
        sourceId: Number(info.lastInsertRowid),
        entryDate,
        description: desc,
        lines,
        referenceNo: pnr || ticket_number || num,
        currency: custCur
      });
    }

    // Update Customer Balance (add unpaid debt to customer balance)
    const custPaid = Number(req.body.paid_amount || 0);
    const custUnpaid = custPayMethod === 'credit' ? sell : Math.max(0, sell - custPaid);
    if (custUnpaid > 0 && customer_id) {
      try {
        db.prepare("UPDATE customers SET balance = balance + ? WHERE id = ?").run(custUnpaid, customer_id);
      } catch (e) {
        console.error("Error updating customer balance:", e);
      }
    }

    // Update Supplier Balance (add cost to supplier payable balance if credit/unpaid)
    const suppPaid = Number(req.body.supplier_paid_amount || 0);
    const suppUnpaid = suppPayMethod === 'credit' ? cost : Math.max(0, cost - suppPaid);
    if (suppUnpaid > 0 && supplier_id) {
      try {
        db.prepare("UPDATE suppliers SET balance = balance + ? WHERE id = ?").run(suppUnpaid, supplier_id);
      } catch (e) {
        console.error("Error updating supplier balance:", e);
      }
    }

    // Update Safe Balance if cash received
    const effectiveCash = custPayMethod === 'cash' ? sell : custPaid;
    if (effectiveCash > 0 && req.body.safe_id) {
      try {
        db.prepare("UPDATE safes SET balance = balance + ? WHERE id = ?").run(effectiveCash, req.body.safe_id);
      } catch (e) {
        console.error("Error updating safe balance:", e);
      }
    }
  } catch (err) {
    console.error("Journal entry error on booking creation:", err);
  }

  // Auto record commission if configured
  if (comm > 0) {
    try {
      db.prepare(`
        INSERT INTO travel_commissions (
          source_type, source_id, customer_id, supplier_id, supplier_name,
          service_description, cost_amount, sale_amount, commission_amount, commission_rate,
          earned_date, status, agent_user_id, agent_user_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, date('now'), 'earned', ?, ?)
      `).run(
        'ticket', Number(info.lastInsertRowid), customer_id, supplier_id || null, airline_name || supplier_name || 'طيران',
        `عمولة إصدار تذكرة PNR: ${pnr || ''} رقم: ${ticket_number || ''}`, cost, sell, comm,
        sell > 0 ? ((comm / sell) * 100) : 0, user.id, user.name
      );
    } catch {}
  }

  // RULE 30 & 49: Record Audit Log
  recordAuditLog({
    userId: user.id,
    userName: user.name,
    action: "إصدار تذكرة / حجز طيران",
    actionType: "create",
    entityType: "booking",
    entityId: Number(info.lastInsertRowid),
    details: `إصدار تذكرة جديدة PNR: ${pnr || 'بدون'} - التذكرة: ${ticket_number || 'بدون'} - العميل: ${(newBooking as any)?.customer_name} - المبلغ: ${sell} ريال`,
    newData: newBooking
  });

  // Automated Notification Trigger Engine
  try {
    const cust: any = customer_id ? db.prepare("SELECT phone, email, name FROM customers WHERE id = ?").get(customer_id) : null;
    const pax: any = passenger_id ? db.prepare("SELECT phone, email, name_ar, name_en, passport_number FROM travel_passengers WHERE id = ?").get(passenger_id) : null;
    const recipientPhone = pax?.phone || "";
    const customerPhone = cust?.phone || "";
    const recipientEmail = pax?.email || cust?.email || "";

    if (recipientPhone || customerPhone || recipientEmail) {
      const triggerType = (ticket_number || status === 'issued') ? 'ticket_issued' : 'booking_confirmed';
      triggerTravelNotificationEvent({
        event_trigger: triggerType,
        recipient_phone: recipientPhone,
        customer_phone: customerPhone,
        recipient_email: recipientEmail,
        recipient_name: pax?.name_ar || pax?.name_en || cust?.name || "المسافر الكريم",
        customer_name: cust?.name || "العميل الكريم",
        data: {
          passenger_name: pax?.name_ar || pax?.name_en || cust?.name || "المسافر الكريم",
          customer_name: cust?.name || "",
          pnr: pnr || "N/A",
          ticket_number: ticket_number || "قيد الإصدار",
          airline: airline_name || airline_supplier || "الناقل الجوي",
          flight_no: flight_number || "",
          origin: origin_city || origin_airport_code || "",
          destination: destination_city || destination_airport_code || "",
          departure_date: departure_date || "",
          departure_time: departure_time || "",
          seat: "تم التعيين",
          flight_status: resolvedFlightStatus,
          travel_class: travel_class || "اقتصادية",
          total_amount: sell,
          currency: custCur
        },
        entity_type: "booking",
        entity_id: Number(info.lastInsertRowid),
        sent_by: user.name,
        req_origin: getRequestOrigin(req)
      }).catch((e) => console.error("Auto trigger error:", e));
    }
  } catch (err) {
    console.error("Auto notification trigger caught error:", err);
  }

  res.status(201).json(newBooking);
});

router.put("/travel/bookings/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_flights", "ليس لديك صلاحية تعديل حجوزات وتذاكر الطيران")) return;

  const oldBooking = db.prepare("SELECT * FROM travel_bookings WHERE id = ?").get(req.params.id);
  if (!oldBooking) {
    res.status(404).json({ error: "الحجز غير موجود" });
    return;
  }

  const {
    service_type, customer_id, passenger_id, airline_id, airline_name, airline_supplier, flight_number,
    origin_city, origin_airport_code, destination_city, destination_airport_code, routing_details,
    departure_date, departure_time, return_date, arrival_date, arrival_time, travel_class, fare_basis,
    baggage_weight, baggage_pieces, ticket_price, taxes, service_fee, discount, commission,
    ticket_number, pnr, status, flight_status, issue_date, issue_time, cost_price, selling_price,
    payment_status, payment_method, supplier_id, supplier_name, notes, missing_docs,
    customer_currency, supplier_currency, customer_statement, supplier_statement, supplier_payment_method
  } = req.body;

  // RULE 41: Prevent removing customer from ticket
  if (customer_id === null || customer_id === undefined || customer_id === "") {
    res.status(400).json({ error: "قواعد العمل: لا يمكن تعديل التذكرة بإلغاء أو ترك حقل العميل فارغاً" });
    return;
  }

  const cost = Number(cost_price || 0);
  const sell = Number(selling_price || 0);
  const comm = Number(commission || (sell - cost));
  const prof = sell - cost;
  const custPayMethod = payment_method || (oldBooking as any)?.payment_method || 'cash';
  const suppPayMethod = supplier_payment_method || (oldBooking as any)?.supplier_payment_method || 'credit';
  const custCur = customer_currency || (oldBooking as any)?.customer_currency || 'SAR';
  const suppCur = supplier_currency || (oldBooking as any)?.supplier_currency || 'SAR';
  const custStmt = customer_statement || (oldBooking as any)?.customer_statement || `قيمة تذكرة طيران PNR: ${pnr || (oldBooking as any)?.pnr || ''}`;
  const suppStmt = supplier_statement || (oldBooking as any)?.supplier_statement || `تكلفة تذكرة طيران PNR: ${pnr || (oldBooking as any)?.pnr || ''}`;

  const resolvedFlightStatus = flight_status || (oldBooking as any)?.flight_status || (status === "cancelled" ? "ملغاة" : "مؤكدة");

  db.prepare(`
    UPDATE travel_bookings SET
      service_type = ?, customer_id = ?, passenger_id = ?, airline_id = ?, airline_name = ?, airline_supplier = ?, flight_number = ?,
      origin_city = ?, origin_airport_code = ?, destination_city = ?, destination_airport_code = ?, routing_details = ?,
      departure_date = ?, departure_time = ?, return_date = ?, arrival_date = ?, arrival_time = ?, travel_class = ?, fare_basis = ?,
      baggage_weight = ?, baggage_pieces = ?, ticket_price = ?, taxes = ?, service_fee = ?, discount = ?, commission = ?, profit = ?,
      ticket_number = ?, pnr = ?, status = ?, flight_status = ?, issue_date = ?, issue_time = ?, cost_price = ?, selling_price = ?,
      payment_status = ?, payment_method = ?, supplier_id = ?, supplier_name = ?, notes = ?, missing_docs = ?,
      customer_currency = ?, supplier_currency = ?, customer_statement = ?, supplier_statement = ?, supplier_payment_method = ?
    WHERE id = ?
  `).run(
    service_type || 'flight', customer_id || null, passenger_id || null, airline_id || null,
    airline_name || airline_supplier || null, airline_supplier || airline_name || null, flight_number || null,
    origin_city || null, origin_airport_code || null, destination_city || null, destination_airport_code || null,
    routing_details || `${origin_city || ''} -> ${destination_city || ''}`,
    departure_date || null, departure_time || null, return_date || null, arrival_date || null, arrival_time || null,
    travel_class || 'اقتصادية', fare_basis || null, Number(baggage_weight || 30), Number(baggage_pieces || 1),
    Number(ticket_price || 0), Number(taxes || 0), Number(service_fee || 0), Number(discount || 0), comm, prof,
    ticket_number || null, pnr || null, status || 'confirmed', resolvedFlightStatus, issue_date || null, issue_time || null,
    cost, sell, payment_status || (custPayMethod === 'credit' ? 'unpaid' : 'paid'), custPayMethod, 
    supplier_id || null, supplier_name || null, notes || null, missing_docs || null,
    custCur, suppCur, custStmt, suppStmt, suppPayMethod, req.params.id
  );

  const updated = db.prepare(`
    SELECT b.*, c.name as customer_name, p.name_ar as passenger_name_ar
    FROM travel_bookings b
    LEFT JOIN customers c ON c.id = b.customer_id
    LEFT JOIN travel_passengers p ON p.id = b.passenger_id
    WHERE b.id = ?
  `).get(req.params.id);

  // Sync double entry journal
  try {
    const entryDate = issue_date || (oldBooking as any)?.issue_date || new Date().toISOString().slice(0, 10);
    const desc = `قيد تعديل حجز وإصدار تذكرة طيران PNR: ${pnr || (oldBooking as any)?.pnr || ''} رقم: ${ticket_number || (oldBooking as any)?.ticket_number || ''}`;
    const custAcc = getCustomerAccountCode(customer_id);
    const suppAcc = getSupplierAccountCode(supplier_id);
    const lines = buildTravelJournalLines({
      sell, cost, custPayMethod, paid: Number(req.body.paid_amount || 0),
      suppPayMethod, sPaid: Number(req.body.supplier_paid_amount || 0),
      custAcc, suppAcc, revenueAcc: "41001", expenseAcc: "51000",
      custCur, suppCur, custStmt, suppStmt
    });

    if (lines.length > 0) {
      syncJournalEntryForSource({
        sourceType: "booking",
        sourceId: Number(req.params.id),
        entryDate,
        description: desc,
        lines,
        referenceNo: pnr || ticket_number,
        currency: custCur
      });
    }
  } catch (err) {
    console.error("Journal entry error on booking update:", err);
  }

  recordAuditLog({
    userId: user.id,
    userName: user.name,
    action: "تعديل حجز / تذكرة",
    actionType: "update",
    entityType: "booking",
    entityId: Number(req.params.id),
    details: `تعديل التذكرة #${req.params.id} PNR: ${pnr || (oldBooking as any).pnr}`,
    oldData: oldBooking,
    newData: updated
  });

  // Trigger flight WhatsApp notification if newly confirmed/issued on update
  try {
    const prevStatus = (oldBooking as any)?.status;
    const prevTkt = (oldBooking as any)?.ticket_number;
    const newStatus = (updated as any)?.status;
    const newTkt = (updated as any)?.ticket_number;
    if ((newStatus === 'issued' || newStatus === 'confirmed' || newTkt) && (prevStatus !== newStatus || (!prevTkt && newTkt))) {
      const cust: any = customer_id ? db.prepare("SELECT phone, email, name FROM customers WHERE id = ?").get(customer_id) : null;
      const pax: any = passenger_id ? db.prepare("SELECT phone, email, name_ar, name_en FROM travel_passengers WHERE id = ?").get(passenger_id) : null;
      const recipientPhone = pax?.phone || "";
      const customerPhone = cust?.phone || "";
      if (recipientPhone || customerPhone) {
        triggerTravelNotificationEvent({
          event_trigger: newTkt || newStatus === 'issued' ? 'ticket_issued' : 'booking_confirmed',
          recipient_phone: recipientPhone,
          customer_phone: customerPhone,
          recipient_name: pax?.name_ar || pax?.name_en || "المسافر الكريم",
          customer_name: cust?.name || "",
          data: {
            passenger_name: pax?.name_ar || pax?.name_en || cust?.name || "المسافر الكريم",
            customer_name: cust?.name || "",
            pnr: newTkt || pnr || (oldBooking as any)?.pnr || "N/A",
            ticket_number: newTkt || "قيد الإصدار",
            airline: airline_name || airline_supplier || (oldBooking as any)?.airline_name || "الناقل الجوي",
            flight_no: flight_number || (oldBooking as any)?.flight_number || "",
            origin: origin_city || origin_airport_code || "",
            destination: destination_city || destination_airport_code || "",
            departure_date: departure_date || (oldBooking as any)?.departure_date || "",
            departure_time: departure_time || (oldBooking as any)?.departure_time || "",
            seat: "تم التعيين",
            flight_status: resolvedFlightStatus,
            travel_class: travel_class || (oldBooking as any)?.travel_class || "اقتصادية",
            total_amount: sell,
            currency: custCur
          },
          entity_type: "booking",
          entity_id: Number(req.params.id),
          sent_by: user.name,
          req_origin: getRequestOrigin(req)
        }).catch((e) => console.error("Flight update trigger error:", e));
      }
    }
  } catch (err) {
    console.error("Flight update auto notification error:", err);
  }

  res.json(updated);
});

router.delete("/travel/bookings/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_flights", "ليس لديك صلاحية حذف حجوزات وتذاكر الطيران")) return;

  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : (typeof req.query?.reason === "string" ? req.query.reason : undefined);
    const archived = archiveEntityToRecycleBin({
      entityType: "booking",
      entityId: Number(req.params.id),
      userId: user.id,
      userName: user.name || user.username,
      reason,
    });
    res.json({
      ok: true,
      recycle_bin_id: archived.recycleBinId,
      expires_at: archived.expiresAt,
      message: "تم نقل تذكرة الطيران إلى سلة المحذوفات وعكس قيودها بنجاح ويمكنك التراجع",
    });
  } catch (err: any) {
    res.status(err?.message?.includes("غير موجود") ? 404 : 400).json({ error: err?.message || "تعذر حذف تذكرة الطيران" });
  }
});


// ==========================================
// 3. REFUND SYSTEM (إلغاء واسترجاع التذاكر)
// ==========================================
router.get("/travel/refunds", (_req, res) => {
  const rows = db.prepare(`
    SELECT r.*, c.name as customer_name, p.name_ar as passenger_name
    FROM travel_ticket_refunds r
    LEFT JOIN customers c ON c.id = r.customer_id
    LEFT JOIN travel_passengers p ON p.id = r.passenger_id
    ORDER BY r.id DESC
  `).all();
  res.json(rows);
});

router.post("/travel/refunds", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_return", "ليس لديك صلاحية تنفيذ عمليات استرجاع التذاكر")) return;

  const {
    booking_id, ticket_number, pnr, customer_id, passenger_id,
    original_ticket_price, original_selling_price, airline_penalty,
    office_refund_fee, refunded_commission, refund_reason, payment_method, safe_id
  } = req.body;

  const origPrice = Number(original_ticket_price || 0);
  const origSell = Number(original_selling_price || origPrice);
  const penalty = Number(airline_penalty || 0);
  const officeFee = Number(office_refund_fee || 0);
  const refComm = Number(refunded_commission || 0);

  // RULE 41: Prevent refund amount greater than paid
  if (penalty < 0 || officeFee < 0) {
    res.status(400).json({ error: "قواعد العمل: لا يمكن إدخال قيم غرامات سالبة" });
    return;
  }

  const netRefundToCustomer = origSell - penalty - officeFee;

  if (netRefundToCustomer > origSell) {
    res.status(400).json({ error: "قواعد العمل: لا يمكن استرجاع مبلغ أكبر من المبلغ المدفوع / سعر البيع الأصلي" });
    return;
  }

  if (penalty > origSell) {
    res.status(400).json({ error: "قواعد العمل: غرامة الاسترجاع لا يمكن أن تتجاوز قيمة البيع الإجمالية للتذكرة" });
    return;
  }

  const officeNetProfitLoss = officeFee - refComm;
  const refNum = `REF-${Date.now().toString().slice(-6)}`;

  const stmt = db.prepare(`
    INSERT INTO travel_ticket_refunds (
      refund_number, booking_id, ticket_number, pnr, customer_id, passenger_id,
      original_ticket_price, original_selling_price, airline_penalty, office_refund_fee,
      refunded_commission, net_refund_to_customer, office_net_profit_loss, refund_reason,
      payment_method, safe_id, user_id, user_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    refNum, booking_id || null, ticket_number || null, pnr || null, customer_id || null, passenger_id || null,
    origPrice, origSell, penalty, officeFee, refComm, netRefundToCustomer, officeNetProfitLoss,
    refund_reason || 'طلب العميل', payment_method || 'cash', safe_id || 1, user.id, user.name
  );

  // Update booking status to refunded
  if (booking_id) {
    db.prepare("UPDATE travel_bookings SET status = 'refunded', notes = COALESCE(notes, '') || ? WHERE id = ?")
      .run(` | تم استرجاع التذكرة بموجب عملية رقم ${refNum}`, booking_id);
  }

  // Double entry accounting journal record
  try {
    const custAcc = getCustomerAccountCode(customer_id);
    const debitSafeAcc = payment_method === 'bank' ? '11120' : '11100';
    const lines: any[] = [
      { account_code: "41001", debit: origSell, credit: 0, description: `إلغاء إيراد عمولة ومبيعات التذكرة المسترجعة PNR: ${pnr || ''}` },
      { account_code: debitSafeAcc, debit: 0, credit: Math.max(0, netRefundToCustomer), description: `صرف المبلغ المسترد للعميل` }
    ];
    if (officeFee > 0) {
      lines.push({ account_code: "45000", debit: 0, credit: officeFee, description: `إيراد رسوم استرجاع المكتب` });
    }
    if (penalty > 0) {
      lines.push({ account_code: "51000", debit: penalty, credit: 0, description: `تكلفة غرامة إلغاء شركة الطيران` });
    }
    syncJournalEntryForSource({
      sourceType: "ticket_refund",
      sourceId: Number(info.lastInsertRowid),
      entryDate: new Date().toISOString().slice(0, 10),
      description: `استرجاع تذكرة طيران PNR: ${pnr || ''} / رقم: ${ticket_number || ''}`,
      lines,
      referenceNo: refNum
    });
  } catch (err) {
    console.error("Journal entry error on refund:", err);
  }

  const newRefund = db.prepare("SELECT * FROM travel_ticket_refunds WHERE id = ?").get(info.lastInsertRowid);

  // RULE 30 & 49: Record Audit Log
  recordAuditLog({
    userId: user.id,
    userName: user.name,
    action: "استرجاع تذكرة طيران",
    actionType: "refund",
    entityType: "refund",
    entityId: Number(info.lastInsertRowid),
    details: `عملية استرجاع ${refNum} لتذكرة ${ticket_number || ''} PNR: ${pnr || ''} - المبلغ المسترد: ${netRefundToCustomer} ريال (غرامة الناقل: ${penalty} - رسوم المكتب: ${officeFee})`,
    newData: newRefund
  });

  res.status(201).json(newRefund);
});


// ==========================================
// 4. BOOKING MODIFICATIONS (تعديل التذاكر والحجوزات)
// ==========================================
router.get("/travel/modifications", (req, res) => {
  const { booking_id } = req.query;
  let sql = `SELECT m.* FROM travel_booking_modifications m WHERE 1=1`;
  const params: any[] = [];
  if (booking_id) { sql += ` AND m.booking_id = ?`; params.push(booking_id); }
  sql += ` ORDER BY m.id DESC`;
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.post("/travel/modifications", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_return", "ليس لديك صلاحية تعديل وإعادة إصدار التذاكر")) return;

  const {
    booking_id, pnr, modification_type, old_flight_details, new_flight_details,
    fare_difference, airline_reissue_fee, office_modification_fee, notes
  } = req.body;

  const fareDiff = Number(fare_difference || 0);
  const reissueFee = Number(airline_reissue_fee || 0);
  const officeFee = Number(office_modification_fee || 0);
  const totalCost = fareDiff + reissueFee;
  const totalCharge = totalCost + officeFee;

  const stmt = db.prepare(`
    INSERT INTO travel_booking_modifications (
      booking_id, pnr, modification_type, old_flight_details, new_flight_details,
      fare_difference, airline_reissue_fee, office_modification_fee,
      total_additional_cost, total_additional_charge_to_customer, notes, user_id, user_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    booking_id || null, pnr || null, modification_type || 'تغيير رحلة',
    old_flight_details || null, new_flight_details || null,
    fareDiff, reissueFee, officeFee, totalCost, totalCharge, notes || null, user.id, user.name
  );

  // Update original booking
  if (booking_id) {
    db.prepare(`
      UPDATE travel_bookings SET
        cost_price = cost_price + ?,
        selling_price = selling_price + ?,
        notes = COALESCE(notes, '') || ?
      WHERE id = ?
    `).run(totalCost, totalCharge, `\n[تم التعديل: ${modification_type} - رسوم ${totalCharge}]`, booking_id);
  }

  const modId = Number(info.lastInsertRowid);

  // Accounting double entry journal for ticket modification
  try {
    const bk: any = booking_id ? db.prepare("SELECT * FROM travel_bookings WHERE id = ?").get(booking_id) : null;
    const custAcc = getCustomerAccountCode(bk?.customer_id);
    const suppAcc = getSupplierAccountCode(bk?.supplier_id);
    const modCur = bk?.currency || 'SAR';
    const modLines: any[] = [];
    if (totalCharge > 0) {
      modLines.push(
        { account_code: custAcc, debit: totalCharge, credit: 0, description: `استحقاق رسوم تعديل وإعادة إصدار تذكرة PNR: ${pnr || ''} (${modification_type})`, currency: modCur },
        { account_code: "41001", debit: 0, credit: totalCharge, description: `إيرادات فروقات أسعار وعمولات تعديل التذاكر`, currency: modCur }
      );
    }
    if (totalCost > 0) {
      modLines.push(
        { account_code: "51000", debit: totalCost, credit: 0, description: `تكلفة فرق سعر وغرامة تعديل التذكرة PNR: ${pnr || ''}`, currency: modCur },
        { account_code: suppAcc, debit: 0, credit: totalCost, description: `مستحقات شركة الطيران لتعديل التذكرة`, currency: modCur }
      );
    }
    if (modLines.length > 0) {
      syncJournalEntryForSource({
        sourceType: "modification",
        sourceId: modId,
        entryDate: new Date().toISOString().slice(0, 10),
        description: `قيد تعديل حجز وتذكرة طيران PNR: ${pnr || ''} - ${modification_type}`,
        lines: modLines,
        referenceNo: pnr || `MOD-${modId}`,
        currency: modCur
      });
    }
  } catch (modJournalErr) {
    console.error("Journal entry error on ticket modification:", modJournalErr);
  }

  const newMod = db.prepare("SELECT * FROM travel_booking_modifications WHERE id = ?").get(modId);
  res.status(201).json(newMod);
});


// ==========================================
// 5. DOCUMENTS MANAGEMENT (إدارة الوثائق والجوازات)
// ==========================================
router.get("/travel/documents", (req, res) => {
  const { customer_id, passenger_id, booking_id, visa_id, document_type, search } = req.query;
  let sql = `
    SELECT d.*, c.name as customer_name, p.name_ar as passenger_name_ar, p.name_en as passenger_name_en, p.passport_number
    FROM travel_documents d
    LEFT JOIN customers c ON c.id = d.customer_id
    LEFT JOIN travel_passengers p ON p.id = d.passenger_id
    WHERE 1=1
  `;
  const params: any[] = [];

  if (customer_id) { sql += ` AND d.customer_id = ?`; params.push(customer_id); }
  if (passenger_id) { sql += ` AND d.passenger_id = ?`; params.push(passenger_id); }
  if (booking_id) { sql += ` AND d.booking_id = ?`; params.push(booking_id); }
  if (visa_id) { sql += ` AND d.visa_id = ?`; params.push(visa_id); }
  if (document_type) { sql += ` AND d.document_type = ?`; params.push(document_type); }
  if (search) {
    sql += ` AND (d.title LIKE ? OR d.file_name LIKE ? OR c.name LIKE ? OR p.name_ar LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s, s);
  }

  sql += ` ORDER BY d.id DESC`;
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.post("/travel/documents", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_travel_customers", "ليس لديك صلاحية رفع أو إضافة وثائق المسافرين")) return;

  const {
    document_type, title, file_url, file_name, file_size, customer_id, passenger_id,
    booking_id, visa_id, expiry_date, notify_before_days, notes
  } = req.body;

  if (!title) {
    res.status(400).json({ error: "عنوان المرفق/الوثيقة مطلوب" });
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO travel_documents (
      document_type, title, file_url, file_name, file_size, customer_id, passenger_id,
      booking_id, visa_id, expiry_date, notify_before_days, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    document_type || 'جواز السفر', title, file_url || null, file_name || null, Number(file_size || 0),
    customer_id || null, passenger_id || null, booking_id || null, visa_id || null,
    expiry_date || null, Number(notify_before_days || 30), notes || null
  );

  const newDoc = db.prepare(`
    SELECT d.*, c.name as customer_name, p.name_ar as passenger_name_ar
    FROM travel_documents d
    LEFT JOIN customers c ON c.id = d.customer_id
    LEFT JOIN travel_passengers p ON p.id = d.passenger_id
    WHERE d.id = ?
  `).get(info.lastInsertRowid);

  res.status(201).json(newDoc);
});

router.delete("/travel/documents/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_travel_customers", "ليس لديك صلاحية حذف وثائق المسافرين")) return;
  db.prepare("DELETE FROM travel_documents WHERE id = ?").run(req.params.id);
  res.status(204).send();
});


// ==========================================
// ==========================================
// 6. AIRLINES MANAGEMENT & SUB-ACCOUNTS (شركات الطيران ودليل الحسابات)
// ==========================================
router.get("/travel/sub-accounts/:code", (req, res) => {
  try {
    const parentCode = req.params.code || "21100";
    if (parentCode.startsWith("211") || parentCode === "21100") {
      syncSupplierAccounts();
    }
    const rows = db.prepare(`
      SELECT id, code, name, type, parent_code, balance, active
      FROM accounts
      WHERE parent_code = ? OR (code LIKE ? AND code != ?)
      ORDER BY code ASC, name ASC
    `).all(parentCode, `${parentCode}%`, parentCode);
    res.json(rows);
  } catch (err: any) {
    console.error("Error in /travel/sub-accounts:", err);
    res.status(500).json({ error: "فشل جلب الحسابات الفرعية" });
  }
});

router.get("/travel/airlines", (_req, res) => {
  try {
    syncSupplierAccounts();
  } catch {}
  const rows = db.prepare("SELECT * FROM travel_airlines ORDER BY name_ar ASC").all();
  res.json(rows);
});

router.post("/travel/airlines", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_flights", "ليس لديك صلاحية إضافة شركات الطيران")) return;

  const { name_ar, name_en, iata_code, icao_code, country, phone, email, agent_name, default_commission_percent, booking_conditions, notes } = req.body;
  if (!name_ar || !iata_code) {
    res.status(400).json({ error: "اسم شركة الطيران وكود IATA مطلوبة" });
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO travel_airlines (name_ar, name_en, iata_code, icao_code, country, phone, email, agent_name, default_commission_percent, booking_conditions, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    name_ar, name_en || null, iata_code.toUpperCase(), icao_code ? icao_code.toUpperCase() : null,
    country || null, phone || null, email || null, agent_name || null,
    Number(default_commission_percent || 0), booking_conditions || null, notes || null
  );

  try {
    syncSupplierAccounts();
  } catch (err) {
    console.error("Error syncing supplier accounts after airline insert:", err);
  }

  const newAirline = db.prepare("SELECT * FROM travel_airlines WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json(newAirline);
});

router.put("/travel/airlines/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_flights", "ليس لديك صلاحية تعديل شركات الطيران")) return;

  const { name_ar, name_en, iata_code, icao_code, country, phone, email, agent_name, default_commission_percent, booking_conditions, notes, active } = req.body;
  db.prepare(`
    UPDATE travel_airlines SET
      name_ar=?, name_en=?, iata_code=?, icao_code=?, country=?, phone=?, email=?, agent_name=?,
      default_commission_percent=?, booking_conditions=?, notes=?, active=?
    WHERE id=?
  `).run(
    name_ar, name_en || null, iata_code ? iata_code.toUpperCase() : '', icao_code ? icao_code.toUpperCase() : null,
    country || null, phone || null, email || null, agent_name || null,
    Number(default_commission_percent || 0), booking_conditions || null, notes || null, active !== undefined ? active : 1, req.params.id
  );

  try {
    syncSupplierAccounts();
  } catch (err) {
    console.error("Error syncing supplier accounts after airline update:", err);
  }

  const updated = db.prepare("SELECT * FROM travel_airlines WHERE id = ?").get(req.params.id);
  res.json(updated);
});

router.delete("/travel/airlines/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_flights", "ليس لديك صلاحية حذف شركات الطيران")) return;
  db.prepare("DELETE FROM travel_airlines WHERE id = ?").run(req.params.id);
  res.status(204).send();
});


// ==========================================
// 7. AIRPORTS & DESTINATIONS (المطارات والوجهات)
// ==========================================
router.get("/travel/airports", (_req, res) => {
  const rows = db.prepare("SELECT * FROM travel_airports ORDER BY country ASC, city ASC").all();
  res.json(rows);
});

router.post("/travel/airports", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_flights", "ليس لديك صلاحية إضافة المطارات والوجهات")) return;

  const { country, city, airport_name_ar, airport_name_en, iata_code, icao_code } = req.body;
  if (!country || !city || !airport_name_ar || !iata_code) {
    res.status(400).json({ error: "الدولة والمدينة واسم المطار وكود IATA مطلوبة" });
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO travel_airports (country, city, airport_name_ar, airport_name_en, iata_code, icao_code)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    country, city, airport_name_ar, airport_name_en || null,
    iata_code.toUpperCase(), icao_code ? icao_code.toUpperCase() : null
  );

  const newAirport = db.prepare("SELECT * FROM travel_airports WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json(newAirport);
});

router.put("/travel/airports/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_flights", "ليس لديك صلاحية تعديل المطارات والوجهات")) return;

  const { country, city, airport_name_ar, airport_name_en, iata_code, icao_code } = req.body;
  db.prepare(`
    UPDATE travel_airports SET country=?, city=?, airport_name_ar=?, airport_name_en=?, iata_code=?, icao_code=?
    WHERE id=?
  `).run(country, city, airport_name_ar, airport_name_en || null, iata_code.toUpperCase(), icao_code ? icao_code.toUpperCase() : null, req.params.id);

  const updated = db.prepare("SELECT * FROM travel_airports WHERE id = ?").get(req.params.id);
  res.json(updated);
});

router.delete("/travel/airports/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_flights", "ليس لديك صلاحية حذف المطارات والوجهات")) return;
  db.prepare("DELETE FROM travel_airports WHERE id = ?").run(req.params.id);
  res.status(204).send();
});


// ==========================================
// 8. HOTELS DATABASE CATALOG (دليل الفنادق)
// ==========================================
router.get("/travel/hotels-db", (_req, res) => {
  try {
    syncSupplierAccounts();
  } catch {}
  const rows = db.prepare("SELECT * FROM travel_hotels_db ORDER BY country ASC, city ASC, name_ar ASC").all();
  res.json(rows);
});

router.post("/travel/hotels-db", (req, res) => {
  try { syncSupplierAccounts(); /* added sync */ } catch {}
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_hotels", "ليس لديك صلاحية إضافة فنادق لدليل الفنادق")) return;

  const { name_ar, name_en, country, city, star_rating, address, phone, email, supplier_name, default_commission_percent, notes } = req.body;
  if (!name_ar || !country || !city) {
    res.status(400).json({ error: "اسم الفندق والدولة والمدينة مطلوبة" });
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO travel_hotels_db (name_ar, name_en, country, city, star_rating, address, phone, email, supplier_name, default_commission_percent, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    name_ar, name_en || null, country, city, Number(star_rating || 4),
    address || null, phone || null, email || null, supplier_name || null,
    Number(default_commission_percent || 0), notes || null
  );

  const newHotel = db.prepare("SELECT * FROM travel_hotels_db WHERE id = ?").get(info.lastInsertRowid);
  try {
    syncSupplierAccounts();
  } catch (syncErr) {
    console.error("Error running syncSupplierAccounts on hotel creation:", syncErr);
  }
  res.status(201).json(newHotel);
});

router.put("/travel/hotels-db/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_hotels", "ليس لديك صلاحية تعديل دليل الفنادق")) return;
  const existing = db.prepare("SELECT * FROM travel_hotels_db WHERE id = ?").get(req.params.id) as any;
  if (!existing) { res.status(404).json({ error: "الفندق غير موجود" }); return; }
  const { name_ar, name_en, country, city, star_rating, address, phone, email, supplier_name, default_commission_percent, notes } = req.body || {};
  db.prepare(`
    UPDATE travel_hotels_db SET
      name_ar = ?, name_en = ?, country = ?, city = ?, star_rating = ?,
      address = ?, phone = ?, email = ?, supplier_name = ?,
      default_commission_percent = ?, notes = ?
    WHERE id = ?
  `).run(
    name_ar ?? existing.name_ar,
    name_en !== undefined ? name_en : existing.name_en,
    country ?? existing.country,
    city ?? existing.city,
    star_rating !== undefined ? Number(star_rating) : existing.star_rating,
    address !== undefined ? address : existing.address,
    phone !== undefined ? phone : existing.phone,
    email !== undefined ? email : existing.email,
    supplier_name !== undefined ? supplier_name : existing.supplier_name,
    default_commission_percent !== undefined ? Number(default_commission_percent) : existing.default_commission_percent,
    notes !== undefined ? notes : existing.notes,
    req.params.id
  );
  const updated = db.prepare("SELECT * FROM travel_hotels_db WHERE id = ?").get(req.params.id);
  res.json(updated);
});

router.delete("/travel/hotels-db/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_hotels", "ليس لديك صلاحية حذف فنادق من دليل الفنادق")) return;
  db.prepare("DELETE FROM travel_hotels_db WHERE id = ?").run(req.params.id);
  res.status(204).send();
});


// ==========================================
// 9. VISAS MANAGEMENT (التأشيرات المتطورة ونظام الطرفين)
// ==========================================
function ensureCustomVisaTypesTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS travel_visa_custom_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      category TEXT DEFAULT 'custom',
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);
}

router.get("/travel/visa-types", (_req, res) => {
  try {
    ensureCustomVisaTypesTable();
    const customRows = db.prepare("SELECT id, name, category, created_at FROM travel_visa_custom_types ORDER BY id ASC").all() as any[];
    const usedRows = db.prepare("SELECT DISTINCT visa_type as name FROM travel_visas WHERE visa_type IS NOT NULL AND TRIM(visa_type) != ''").all() as any[];
    const seen = new Set<string>();
    const combined: { id?: number; name: string; category: string }[] = [];
    for (const r of customRows) {
      const n = String(r.name || "").trim();
      if (n && !seen.has(n)) {
        seen.add(n);
        combined.push({ id: r.id, name: n, category: r.category || "custom" });
      }
    }
    for (const r of usedRows) {
      const n = String(r.name || "").trim();
      if (n && !seen.has(n)) {
        seen.add(n);
        combined.push({ name: n, category: "used" });
      }
    }
    res.json(combined);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "تعذر تحميل أنواع التأشيرات" });
  }
});

router.post("/travel/visa-types", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_visas_buses", "ليس لديك صلاحية إضافة أنواع التأشيرات")) return;
  try {
    ensureCustomVisaTypesTable();
    const rawName = String(req.body?.name || "").trim();
    const category = String(req.body?.category || "custom").trim();
    if (!rawName) {
      res.status(400).json({ error: "يرجى إدخال اسم نوع التأشيرة الجديد" });
      return;
    }
    db.prepare(`
      INSERT OR IGNORE INTO travel_visa_custom_types (name, category, created_by)
      VALUES (?, ?, ?)
    `).run(rawName, category, user.name || user.username || "system");
    const row = db.prepare("SELECT id, name, category, created_at FROM travel_visa_custom_types WHERE name = ?").get(rawName);
    res.status(201).json(row || { name: rawName, category });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "تعذر إضافة نوع التأشيرة" });
  }
});

router.get("/travel/visas", (req, res) => {
  ensureTravelVisasColumns();
  ensureTravelEmbassiesTable();
  const { customer_id, supplier_office_id, status, visa_type, currency, search, passport_number, customer_name, phone, register_number } = req.query;
  let sql = `
    SELECT v.*, 
           c.name as customer_name, c.phone as customer_phone, c.office_name as customer_office_name,
           c.nationality as customer_nationality, c.country as customer_country,
           p.name_ar as passenger_name_ar, p.name_en as passenger_name_en, p.passport_number, p.phone as passenger_phone, p.passport_expiry_date as passenger_expiry_date,
           p.dob as passenger_dob, p.nationality as passenger_nationality, p.gender as passenger_gender, p.passport_issue_date as passenger_passport_issue_date, p.passport_issue_place as passenger_passport_issue_place,
           CASE WHEN v.supplier_office_id IS NOT NULL AND (v.supplier_source_type IS NULL OR v.supplier_source_type = 'partner_office') THEN po.name ELSE NULL END as supplier_office_official_name,
           CASE WHEN v.supplier_office_id IS NOT NULL AND (v.supplier_source_type IS NULL OR v.supplier_source_type = 'partner_office') THEN po.phone ELSE NULL END as supplier_office_phone,
           CASE WHEN v.supplier_office_id IS NOT NULL AND (v.supplier_source_type IS NULL OR v.supplier_source_type = 'partner_office') THEN po.whatsapp_number ELSE NULL END as supplier_office_whatsapp,
           emb.name as embassy_name, emb.country as embassy_country, emb.city as embassy_city, emb.whatsapp_number as embassy_whatsapp_number, emb.phone as embassy_phone
    FROM travel_visas v
    LEFT JOIN customers c ON c.id = v.customer_id
    LEFT JOIN travel_passengers p ON p.id = v.passenger_id
    LEFT JOIN travel_partner_offices po ON po.id = v.supplier_office_id AND (v.supplier_source_type IS NULL OR v.supplier_source_type = 'partner_office')
    LEFT JOIN travel_embassies emb ON emb.id = v.embassy_id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (customer_id) { sql += ` AND v.customer_id = ?`; params.push(customer_id); }
  if (supplier_office_id) { sql += ` AND v.supplier_office_id = ? AND (v.supplier_source_type IS NULL OR v.supplier_source_type = 'partner_office')`; params.push(supplier_office_id); }
  if (status && status !== "all") { sql += ` AND v.status = ?`; params.push(status); }
  if (visa_type && visa_type !== "all") { sql += ` AND v.visa_type = ?`; params.push(visa_type); }
  if (currency && currency !== "all") { 
    sql += ` AND (v.customer_currency = ? OR v.supplier_currency = ?)`; 
    params.push(currency, currency); 
  }
  if (passport_number) {
    sql += ` AND (v.passport_number LIKE ? OR p.passport_number LIKE ?)`;
    const s = `%${passport_number}%`;
    params.push(s, s);
  }
  if (customer_name) {
    sql += ` AND (c.name LIKE ? OR v.customer_name LIKE ?)`;
    const s = `%${customer_name}%`;
    params.push(s, s);
  }
  if (phone) {
    sql += ` AND (c.phone LIKE ? OR p.phone LIKE ?)`;
    const s = `%${phone}%`;
    params.push(s, s);
  }
  if (register_number) {
    sql += ` AND v.service_voucher_no LIKE ?`;
    params.push(`%${register_number}%`);
  }
  if (search) {
    sql += ` AND (v.visa_number LIKE ? OR v.application_number LIKE ? OR v.country LIKE ? OR c.name LIKE ? OR p.name_ar LIKE ? OR p.name_en LIKE ? OR p.passport_number LIKE ? OR v.supplier_office_name LIKE ? OR po.name LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s, s, s, s, s, s, s);
  }

  sql += ` ORDER BY v.id DESC`;
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.get("/travel/visas/:id/pdf", async (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }

  try {
    const visa = db.prepare(`
      SELECT v.*, 
             c.name as customer_name, c.phone as customer_phone, c.nationality as customer_nationality, c.country as customer_country,
             p.name_ar as passenger_name_ar, p.name_en as passenger_name_en, p.phone as passenger_phone, p.passport_number, p.nationality as passenger_nationality, p.dob as passenger_dob, p.gender as passenger_gender,
             po.name as supplier_office_official_name,
             emb.name as embassy_name, emb.country as embassy_country
      FROM travel_visas v
      LEFT JOIN customers c ON c.id = v.customer_id
      LEFT JOIN travel_passengers p ON p.id = v.passenger_id
      LEFT JOIN travel_partner_offices po ON po.id = v.supplier_office_id
      LEFT JOIN travel_embassies emb ON emb.id = v.embassy_id
      WHERE v.id = ?
    `).get(req.params.id) as any;

    if (!visa) {
      res.status(404).json({ error: "معاملة التأشيرة غير موجودة" });
      return;
    }

    const pdfRes = await generateVisaCertificatePdf(visa, getRequestOrigin(req));
    res.json(pdfRes);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "فشل توليد وثيقة التأشيرة PDF" });
  }
});

router.post("/travel/visas", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_visas_buses", "ليس لديك صلاحية إضافة معاملات التأشيرات")) return;

  ensureTravelVisasColumns();
  ensureTravelEmbassiesTable();

  try {
    const {
      application_number, customer_id, passenger_id, country, visa_type, status,
      application_date, expected_travel_date, expiry_date, duration_days, cost_price, selling_price,
      office_fees, paid_amount, responsible_employee, embassy_entity, supplier_agent,
      supplier_office_id, supplier_office_name, customer_currency, customer_statement,
      supplier_currency, supplier_statement, agency_commission, commission_currency, exchange_rate,
      payment_method, payment_status,
      supplier_payment_method, supplier_payment_status, supplier_paid_amount, supplier_remaining_balance,
      issued_visa_number, issue_date, rejection_reason, rejection_date, delivered_to, delivery_date, delivery_method, delivery_notes, border_number, service_voucher_no,
      checklist_passport, checklist_photos, checklist_hotel, checklist_ticket,
      checklist_bank, checklist_job_letter, checklist_insurance, checklist_extra,
      missing_docs, notes,
      embassy_id, embassy_fees, extra_services_fees, other_expenses, discount_amount, tax_amount, is_free,
      supplier_source_type, supplier_ref_id, supplier_account_code
    } = req.body;

    const finalCountry = (country && String(country).trim()) || 'المملكة العربية السعودية';
    const payMethod = payment_method || 'cash';
    const suppPayMethod = supplier_payment_method || payMethod || 'credit';
    const cost = Number(cost_price || 0);
    const isFree = is_free ? 1 : 0;
    const sell = isFree ? 0 : Number(selling_price || 0);

    // If payment_method is credit (آجل), prevent register payment unless partial is explicitly chosen
    let paid = Number(paid_amount !== undefined ? paid_amount : (payMethod === 'credit' ? 0 : sell));
    if (payMethod === 'credit' && payment_status === 'unpaid') {
      paid = 0;
    }
    const rem = sell - paid;
    const payStatus = isFree ? 'free' : (payment_status || (paid > 0 ? (paid >= sell ? 'paid' : 'partial') : (payMethod === 'credit' ? 'unpaid' : 'paid')));

    let sPaid = Number(supplier_paid_amount !== undefined ? supplier_paid_amount : (suppPayMethod === 'cash' ? cost : 0));
    if (suppPayMethod === 'credit' && supplier_payment_status === 'unpaid') {
      sPaid = 0;
    }
    const sRem = Number(supplier_remaining_balance !== undefined ? supplier_remaining_balance : (cost - sPaid));
    const sStatus = supplier_payment_status || (sPaid >= cost ? 'paid' : (sPaid > 0 ? 'partial' : 'unpaid'));

    const appNum = application_number || `VSA-${Date.now().toString().slice(-6)}`;
    const comm = agency_commission !== undefined && agency_commission !== "" ? Number(agency_commission) : (sell - cost);

    // Strict source-aware supplier/partner office resolution to prevent cross-table ID collisions
    const srcType = supplier_source_type ? String(supplier_source_type) : "";
    const refId = supplier_ref_id ? Number(supplier_ref_id) : (supplier_office_id ? Number(supplier_office_id) : null);
    let suppName = supplier_office_name;
    let resolvedAccCode = supplier_account_code || "";

    if (srcType === "partner_office" && refId) {
      const off: any = db.prepare("SELECT name, account_code FROM travel_partner_offices WHERE id = ?").get(refId);
      if (off) { suppName = suppName || off.name; resolvedAccCode = resolvedAccCode || off.account_code || ""; }
    } else if (srcType === "supplier" && refId) {
      const sup: any = db.prepare("SELECT name, account_code FROM suppliers WHERE id = ?").get(refId);
      if (sup) { suppName = suppName || sup.name; resolvedAccCode = resolvedAccCode || sup.account_code || ""; }
    } else if (srcType === "travel_supplier" && refId) {
      const ts: any = db.prepare("SELECT name, account_code FROM travel_suppliers WHERE id = ?").get(refId);
      if (ts) { suppName = suppName || ts.name; resolvedAccCode = resolvedAccCode || ts.account_code || ""; }
    } else if (srcType === "account" && (refId || resolvedAccCode)) {
      const acc: any = db.prepare("SELECT name, code FROM accounts WHERE id = ? OR code = ?").get(refId, String(resolvedAccCode || refId));
      if (acc) { suppName = suppName || acc.name; resolvedAccCode = resolvedAccCode || acc.code || ""; }
    } else if (supplier_office_id && !suppName) {
      // Legacy fallback when supplier_source_type is not specified
      const off: any = db.prepare("SELECT name, account_code FROM travel_partner_offices WHERE id = ?").get(supplier_office_id);
      if (off) {
        suppName = off.name;
        resolvedAccCode = resolvedAccCode || off.account_code || "";
      } else {
        const sup: any = db.prepare("SELECT name, account_code FROM suppliers WHERE id = ?").get(supplier_office_id);
        if (sup) {
          suppName = sup.name;
          resolvedAccCode = resolvedAccCode || sup.account_code || "";
        } else {
          const ts: any = db.prepare("SELECT name, account_code FROM travel_suppliers WHERE id = ?").get(supplier_office_id);
          if (ts) {
            suppName = ts.name;
            resolvedAccCode = resolvedAccCode || ts.account_code || "";
          } else {
            const acc: any = db.prepare("SELECT name, code FROM accounts WHERE id = ? OR code = ?").get(supplier_office_id, String(supplier_office_id));
            if (acc) { suppName = acc.name; resolvedAccCode = resolvedAccCode || acc.code || ""; }
          }
        }
      }
    }

    // Only store supplier_office_id if it actually belongs to travel_partner_offices (or legacy unspecified)
    const persistedPartnerOfficeId = (!srcType || srcType === "partner_office")
      ? (supplier_office_id ? Number(supplier_office_id) : null)
      : null;

    // Generate service voucher sequence e.g. 02026/1921-X if not provided
    let voucherNo = service_voucher_no;
    if (!voucherNo) {
      const currentYear = new Date().getFullYear();
      const countVouchers = (db.prepare("SELECT COUNT(*) as c FROM travel_visas").get() as any)?.c || 0;
      voucherNo = `0${currentYear}/1921-${countVouchers + 1}`;
    }

    const stmt = db.prepare(`
      INSERT INTO travel_visas (
        visa_number, application_number, customer_id, passenger_id, country, visa_type, status,
        application_date, expected_travel_date, expiry_date, duration_days, cost_price, selling_price,
        office_fees, paid_amount, remaining_balance, responsible_employee, embassy_entity, supplier_agent,
        supplier_office_id, supplier_office_name, supplier_source_type, supplier_ref_id, supplier_account_code,
        customer_currency, customer_statement,
        supplier_currency, supplier_statement, agency_commission, commission_currency, exchange_rate,
        payment_method, payment_status,
        supplier_payment_method, supplier_payment_status, supplier_paid_amount, supplier_remaining_balance,
        issued_visa_number, issue_date, rejection_reason, rejection_date, delivered_to, delivery_date, delivery_method, delivery_notes, border_number, service_voucher_no,
        checklist_passport, checklist_photos, checklist_hotel, checklist_ticket,
        checklist_bank, checklist_job_letter, checklist_insurance, checklist_extra,
        missing_docs, notes,
        embassy_id, embassy_fees, extra_services_fees, other_expenses, discount_amount, tax_amount, is_free
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const info = stmt.run(
      appNum, appNum, customer_id ? Number(customer_id) : null, passenger_id ? Number(passenger_id) : null,
      finalCountry, visa_type || 'تأشيرة عمرة', status || 'under_process',
      application_date || getBusinessDate("travel"), expected_travel_date || null, expiry_date || null,
      Number(duration_days || 30), cost, sell, Number(office_fees || 0), paid, rem,
      responsible_employee || user.name, embassy_entity || null, supplier_agent || suppName || null,
      persistedPartnerOfficeId, suppName || null, srcType || (persistedPartnerOfficeId ? 'partner_office' : null), refId, resolvedAccCode || null,
      customer_currency || 'SAR', customer_statement || null,
      supplier_currency || 'SAR', supplier_statement || null,
      comm, commission_currency || customer_currency || 'SAR', Number(exchange_rate || 1),
      payMethod, payStatus,
      suppPayMethod, sStatus, sPaid, sRem,
      issued_visa_number || null, issue_date || null, rejection_reason || null, rejection_date || null, delivered_to || null, delivery_date || null, delivery_method || null, delivery_notes || null, border_number || null, voucherNo,
      checklist_passport ? 1 : 0, checklist_photos ? 1 : 0, checklist_hotel ? 1 : 0, checklist_ticket ? 1 : 0,
      checklist_bank ? 1 : 0, checklist_job_letter ? 1 : 0, checklist_insurance ? 1 : 0, checklist_extra ? 1 : 0,
      missing_docs || null, notes || null,
      embassy_id ? Number(embassy_id) : null, Number(embassy_fees || 0), Number(extra_services_fees || 0), Number(other_expenses || 0), Number(discount_amount || 0), Number(tax_amount || 0), isFree
    );

    const newVisa = db.prepare(`SELECT * FROM travel_visas WHERE id = ?`).get(info.lastInsertRowid);

  // Financial accounting journal entry
  try {
    const entryDate = application_date || getBusinessDate("travel");
    const desc = customer_statement || `معاملة ${visa_type || 'تأشيرة'} (${payMethod === 'credit' ? 'آجل' : payMethod === 'bank' ? 'تحويل بنكي' : 'نقداً'}) - ${country || 'السعودية'}`;
    const custAcc = getCustomerAccountCode(customer_id);
    const suppAcc = getSupplierAccountCode(resolvedAccCode || suppName || supplier_agent || persistedPartnerOfficeId);
    const visaCur = customer_currency || supplier_currency || 'SAR';
    const lines = buildTravelJournalLines({
      sell, cost, custPayMethod: payMethod, paid,
      suppPayMethod, sPaid,
      custAcc, suppAcc, revenueAcc: "43001", expenseAcc: "53000",
      custCur: customer_currency || visaCur, suppCur: supplier_currency || visaCur,
      custStmt: customer_statement || `رسوم معاملة ${visa_type || 'تأشيرة'} - ${appNum}`,
      suppStmt: supplier_statement || `تكلفة معاملة ${visa_type || 'تأشيرة'} - ${appNum}`
    });

    syncJournalEntryForSource({
      sourceType: "visa",
      sourceId: Number(info.lastInsertRowid),
      entryDate,
      description: desc,
      lines,
      referenceNo: appNum,
      currency: visaCur
    });
  } catch (err) {
    console.error("Journal entry error on visa creation:", err);
  }

  // Trigger Visa WhatsApp Notification respecting Notifications Hub settings
  try {
    const vRow: any = newVisa;
    const cust: any = vRow?.customer_id ? db.prepare("SELECT phone, email, name, nationality, country FROM customers WHERE id = ?").get(vRow.customer_id) : null;
    const pax: any = vRow?.passenger_id ? db.prepare("SELECT phone, email, name_ar, name_en, passport_number, nationality FROM travel_passengers WHERE id = ?").get(vRow.passenger_id) : null;
    const recipientPhone = pax?.phone || "";
    const customerPhone = cust?.phone || "";
    if (recipientPhone || customerPhone) {
      triggerTravelNotificationEvent({
        event_trigger: "visa_ready",
        recipient_phone: recipientPhone,
        customer_phone: customerPhone,
        recipient_name: pax?.name_ar || pax?.name_en || "المسافر الكريم",
        customer_name: cust?.name || "",
        data: {
          customer_name: cust?.name || "",
          passenger_name: pax?.name_ar || pax?.name_en || cust?.name || "المسافر الكريم",
          nationality: pax?.nationality || cust?.nationality || "",
          passenger_nationality: pax?.nationality || "",
          customer_nationality: cust?.nationality || cust?.country || "",
          country: finalCountry,
          visa_type: visa_type || "تأشيرة",
          passport_no: pax?.passport_number || "---",
          visa_code: vRow?.issued_visa_number || vRow?.application_number || vRow?.visa_number || appNum,
          application_number: appNum,
          status: vRow?.status || "under_process",
          total_amount: sell,
          currency: customer_currency || "SAR"
        },
        entity_type: "visa",
        entity_id: Number(info.lastInsertRowid),
        sent_by: user.name,
        req_origin: getRequestOrigin(req)
      }).catch((e) => console.error("Visa create auto trigger error:", e));
    }
    const createdStatus = String(vRow?.status || "");
    if (
      vRow?.embassy_id ||
      ["sent_to_embassy", "in_embassy", "under_process", "في السفارة", "تم الإرسال للسفارة"].includes(createdStatus)
    ) {
      triggerEmbassyAutoNotification({
        visaId: Number(info.lastInsertRowid),
        eventType: "outward",
        sentBy: user.name || user.username,
        reqOrigin: getRequestOrigin(req),
      }).catch((e) => console.error("Embassy auto trigger on visa create error:", e));
    }
  } catch (err) {
    console.error("Visa create auto notification error:", err);
  }

  res.status(201).json(newVisa);
  } catch (err: any) {
    console.error("Error creating visa:", err);
    let errMsg = err.message;
    if (errMsg.includes("FOREIGN KEY constraint failed")) {
      errMsg = "فشل الحفظ بسبب عدم تطابق الحسابات أو البيانات المرتبطة (مثل العميل أو المسافر أو المورد) في النظام. يرجى التحقق من صحة المدخلات.";
    } else if (errMsg.includes("UNIQUE constraint failed")) {
      errMsg = "هذا الرقم أو المعاملة مسجلة بالفعل في النظام ومكررة.";
    }
    res.status(500).json({ error: errMsg });
  }
});

router.put("/travel/visas/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_visas_buses", "ليس لديك صلاحية تعديل معاملات التأشيرات")) return;

  ensureTravelVisasColumns();
  ensureTravelEmbassiesTable();

  try {
    const {
      customer_id, passenger_id, country, visa_type, status, application_date, expected_travel_date, expiry_date, duration_days,
      cost_price, selling_price, office_fees, paid_amount, responsible_employee, embassy_entity, supplier_agent,
      supplier_office_id, supplier_office_name, customer_currency, customer_statement,
      supplier_currency, supplier_statement, agency_commission, commission_currency, exchange_rate,
      payment_method, payment_status,
      supplier_payment_method, supplier_payment_status, supplier_paid_amount, supplier_remaining_balance,
      issued_visa_number, issue_date, rejection_reason, rejection_date, delivered_to, delivery_date, delivery_method, delivery_notes, border_number, service_voucher_no,
      checklist_passport, checklist_photos, checklist_hotel, checklist_ticket,
      checklist_bank, checklist_job_letter, checklist_insurance, checklist_extra,
      missing_docs, notes,
      embassy_id, embassy_fees, extra_services_fees, other_expenses, discount_amount, tax_amount, is_free,
      supplier_source_type, supplier_ref_id, supplier_account_code
    } = req.body;

    const finalCountry = (country && String(country).trim()) || 'المملكة العربية السعودية';
    const cost = Number(cost_price || 0);
    const isFree = is_free ? 1 : 0;
    const sell = isFree ? 0 : Number(selling_price || 0);
    const payMethod = payment_method || 'cash';
    const suppPayMethod = supplier_payment_method || 'credit';

    // If payment_method is credit (آجل), prevent register payment unless partial is explicitly chosen
    let paid = Number(paid_amount !== undefined ? paid_amount : (payMethod === 'credit' ? 0 : sell));
    if (payMethod === 'credit' && payment_status === 'unpaid') {
      paid = 0;
    }
    const rem = sell - paid;
    const payStatus = isFree ? 'free' : (payment_status || (paid >= sell ? 'paid' : (paid > 0 ? 'partial' : 'unpaid')));

    let sPaid = Number(supplier_paid_amount !== undefined ? supplier_paid_amount : (suppPayMethod === 'cash' ? cost : 0));
    if (suppPayMethod === 'credit' && supplier_payment_status === 'unpaid') {
      sPaid = 0;
    }
    const sRem = Number(supplier_remaining_balance !== undefined ? supplier_remaining_balance : (cost - sPaid));
    const sStatus = supplier_payment_status || (sPaid >= cost ? 'paid' : (sPaid > 0 ? 'partial' : 'unpaid'));

    const comm = agency_commission !== undefined && agency_commission !== "" ? Number(agency_commission) : (sell - cost);

    // Strict source-aware supplier/partner office resolution to prevent cross-table ID collisions
    const srcType = supplier_source_type ? String(supplier_source_type) : "";
    const refId = supplier_ref_id ? Number(supplier_ref_id) : (supplier_office_id ? Number(supplier_office_id) : null);
    let suppName = supplier_office_name;
    let resolvedAccCode = supplier_account_code || "";

    if (srcType === "partner_office" && refId) {
      const off: any = db.prepare("SELECT name, account_code FROM travel_partner_offices WHERE id = ?").get(refId);
      if (off) { suppName = suppName || off.name; resolvedAccCode = resolvedAccCode || off.account_code || ""; }
    } else if (srcType === "supplier" && refId) {
      const sup: any = db.prepare("SELECT name, account_code FROM suppliers WHERE id = ?").get(refId);
      if (sup) { suppName = suppName || sup.name; resolvedAccCode = resolvedAccCode || sup.account_code || ""; }
    } else if (srcType === "travel_supplier" && refId) {
      const ts: any = db.prepare("SELECT name, account_code FROM travel_suppliers WHERE id = ?").get(refId);
      if (ts) { suppName = suppName || ts.name; resolvedAccCode = resolvedAccCode || ts.account_code || ""; }
    } else if (srcType === "account" && (refId || resolvedAccCode)) {
      const acc: any = db.prepare("SELECT name, code FROM accounts WHERE id = ? OR code = ?").get(refId, String(resolvedAccCode || refId));
      if (acc) { suppName = suppName || acc.name; resolvedAccCode = resolvedAccCode || acc.code || ""; }
    } else if (supplier_office_id && !suppName) {
      const off: any = db.prepare("SELECT name, account_code FROM travel_partner_offices WHERE id = ?").get(supplier_office_id);
      if (off) {
        suppName = off.name;
        resolvedAccCode = resolvedAccCode || off.account_code || "";
      } else {
        const sup: any = db.prepare("SELECT name, account_code FROM suppliers WHERE id = ?").get(supplier_office_id);
        if (sup) {
          suppName = sup.name;
          resolvedAccCode = resolvedAccCode || sup.account_code || "";
        } else {
          const ts: any = db.prepare("SELECT name, account_code FROM travel_suppliers WHERE id = ?").get(supplier_office_id);
          if (ts) {
            suppName = ts.name;
            resolvedAccCode = resolvedAccCode || ts.account_code || "";
          } else {
            const acc: any = db.prepare("SELECT name, code FROM accounts WHERE id = ? OR code = ?").get(supplier_office_id, String(supplier_office_id));
            if (acc) { suppName = acc.name; resolvedAccCode = resolvedAccCode || acc.code || ""; }
          }
        }
      }
    }

    const persistedPartnerOfficeId = (!srcType || srcType === "partner_office")
      ? (supplier_office_id ? Number(supplier_office_id) : null)
      : null;

    db.prepare(`
      UPDATE travel_visas SET
        customer_id=?, passenger_id=?, country=?, visa_type=?, status=?, application_date=?, expected_travel_date=?, expiry_date=?, duration_days=?,
        cost_price=?, selling_price=?, office_fees=?, paid_amount=?, remaining_balance=?,
        responsible_employee=?, embassy_entity=?, supplier_agent=?,
        supplier_office_id=?, supplier_office_name=?, supplier_source_type=?, supplier_ref_id=?, supplier_account_code=?,
        customer_currency=?, customer_statement=?,
        supplier_currency=?, supplier_statement=?, agency_commission=?, commission_currency=?, exchange_rate=?,
        payment_method=?, payment_status=?,
        supplier_payment_method=?, supplier_payment_status=?, supplier_paid_amount=?, supplier_remaining_balance=?,
        issued_visa_number=?, issue_date=?, rejection_reason=?, rejection_date=?, delivered_to=?, delivery_date=?, delivery_method=?, delivery_notes=?, border_number=?, service_voucher_no=?,
        checklist_passport=?, checklist_photos=?, checklist_hotel=?, checklist_ticket=?,
        checklist_bank=?, checklist_job_letter=?, checklist_insurance=?, checklist_extra=?,
        missing_docs=?, notes=?,
        embassy_id=?, embassy_fees=?, extra_services_fees=?, other_expenses=?, discount_amount=?, tax_amount=?, is_free=?
      WHERE id=?
    `).run(
      customer_id ? Number(customer_id) : null, passenger_id ? Number(passenger_id) : null,
      finalCountry, visa_type || 'تأشيرة عمرة', status || 'under_process',
      application_date || new Date().toISOString().slice(0, 10), expected_travel_date || null, expiry_date || null, Number(duration_days || 30),
      cost, sell, Number(office_fees || 0), paid, rem,
      responsible_employee || user.name, embassy_entity || null, supplier_agent || suppName || null,
      persistedPartnerOfficeId, suppName || null, srcType || (persistedPartnerOfficeId ? 'partner_office' : null), refId, resolvedAccCode || null,
      customer_currency || 'SAR', customer_statement || null,
      supplier_currency || 'SAR', supplier_statement || null,
      comm, commission_currency || customer_currency || 'SAR', Number(exchange_rate || 1),
      payMethod, payStatus,
      suppPayMethod, sStatus, sPaid, sRem,
      issued_visa_number || null, issue_date || null, rejection_reason || null, rejection_date || null, delivered_to || null, delivery_date || null, delivery_method || null, delivery_notes || null, border_number || null, service_voucher_no || null,
      checklist_passport ? 1 : 0, checklist_photos ? 1 : 0, checklist_hotel ? 1 : 0, checklist_ticket ? 1 : 0,
      checklist_bank ? 1 : 0, checklist_job_letter ? 1 : 0, checklist_insurance ? 1 : 0, checklist_extra ? 1 : 0,
      missing_docs || null, notes || null,
      embassy_id ? Number(embassy_id) : null, Number(embassy_fees || 0), Number(extra_services_fees || 0), Number(other_expenses || 0), Number(discount_amount || 0), Number(tax_amount || 0), isFree,
      req.params.id
    );

  const updated = db.prepare("SELECT * FROM travel_visas WHERE id = ?").get(req.params.id) as any;

  // Sync double entry journal on update
  try {
    const entryDate = application_date || new Date().toISOString().slice(0, 10);
    const desc = customer_statement || `تعديل معاملة ${visa_type || 'تأشيرة'} - ${country || 'السعودية'}`;
    const custAcc = getCustomerAccountCode(customer_id);
    const suppAcc = getSupplierAccountCode(resolvedAccCode || suppName || supplier_agent || persistedPartnerOfficeId);
    const visaCur = customer_currency || supplier_currency || 'SAR';
    const lines = buildTravelJournalLines({
      sell, cost, custPayMethod: payMethod, paid,
      suppPayMethod, sPaid,
      custAcc, suppAcc, revenueAcc: "43001", expenseAcc: "53000",
      custCur: customer_currency || visaCur, suppCur: supplier_currency || visaCur,
      custStmt: customer_statement || `رسوم معاملة ${visa_type || 'تأشيرة'} - ${updated.application_number || req.params.id}`,
      suppStmt: supplier_statement || `تكلفة معاملة ${visa_type || 'تأشيرة'} - ${updated.application_number || req.params.id}`
    });

    syncJournalEntryForSource({
      sourceType: "visa",
      sourceId: Number(req.params.id),
      entryDate,
      description: desc,
      lines,
      referenceNo: updated.application_number || `VSA-${req.params.id}`,
      currency: visaCur
    });
  } catch (err) {
    console.error("Journal entry error on visa update:", err);
  }

  // Auto trigger visa notification if status is ready or approved or delivered
  if (status === "approved" || status === "جاهزة" || status === "issued" || status === "completed" || status === "delivered" || status === "مؤشرة" || status === "مسلمة للعميل") {
    try {
      const cust: any = updated.customer_id ? db.prepare("SELECT phone, email, name, nationality, country FROM customers WHERE id = ?").get(updated.customer_id) : null;
      const pax: any = updated.passenger_id ? db.prepare("SELECT phone, email, name_ar, name_en, passport_number, nationality FROM travel_passengers WHERE id = ?").get(updated.passenger_id) : null;
      const recipientPhone = pax?.phone || "";
      const customerPhone = cust?.phone || "";
      if (recipientPhone || customerPhone) {
        triggerTravelNotificationEvent({
          event_trigger: "visa_ready",
          recipient_phone: recipientPhone,
          customer_phone: customerPhone,
          recipient_name: pax?.name_ar || pax?.name_en || "المسافر الكريم",
          customer_name: cust?.name || "",
          data: {
            customer_name: cust?.name || "",
            passenger_name: pax?.name_ar || pax?.name_en || cust?.name || "",
            nationality: pax?.nationality || cust?.nationality || "",
            passenger_nationality: pax?.nationality || "",
            customer_nationality: cust?.nationality || cust?.country || "",
            country: country || updated.country || "",
            visa_type: visa_type || updated.visa_type || "تأشيرة",
            passport_no: pax?.passport_number || "---",
            visa_code: updated.issued_visa_number || updated.application_number || updated.visa_number || `#VSA-${req.params.id}`,
            application_number: updated.application_number || "",
            status: status || updated.status || "",
            total_amount: sell,
            currency: customer_currency || updated.customer_currency || "SAR"
          },
          entity_type: "visa",
          entity_id: Number(req.params.id),
          sent_by: user.name,
          req_origin: getRequestOrigin(req)
        }).catch((e) => console.error("Visa auto trigger error:", e));
      }
    } catch (err) {
      console.error("Visa auto notification error:", err);
    }
  }

  res.json(updated);
  } catch (err: any) {
    console.error("Error updating visa:", err);
    let errMsg = err.message;
    if (errMsg.includes("FOREIGN KEY constraint failed")) {
      errMsg = "فشل تحديث المعاملة بسبب عدم تطابق الحسابات أو البيانات المرتبطة في النظام. يرجى التأكد من صحة اختيار العميل أو المسافر أو المورد.";
    } else if (errMsg.includes("UNIQUE constraint failed")) {
      errMsg = "فشل التحديث لأن القيمة المدخلة (مثل رقم التأشيرة أو المعاملة) مكررة وموجودة بالفعل في النظام.";
    }
    res.status(500).json({ error: errMsg });
  }
});

// Quick Action Status Update for Visas (مؤشرة، مرفوضة، مسلمة للعميل، في المكتب، قيد المعالجة)
router.put("/travel/visas/:id/status-action", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_visas_buses", "ليس لديك صلاحية تحديث حالات التأشيرات")) return;

  const {
    status,
    issued_visa_number,
    issue_date,
    expiry_date,
    border_number,
    rejection_reason,
    rejection_date,
    delivered_to,
    delivery_date,
    delivery_method,
    delivery_notes,
    missing_docs,
    notes,
    outward_date,
    batch_number,
    outward_voucher_no,
    inward_date,
    inward_note,
    inward_status,
    department,
    delivery_type
  } = req.body;

  const current = db.prepare("SELECT * FROM travel_visas WHERE id = ?").get(req.params.id) as any;
  if (!current) {
    res.status(404).json({ error: "معاملة التأشيرة غير موجودة" });
    return;
  }

  db.prepare(`
    UPDATE travel_visas SET
      status = COALESCE(?, status),
      issued_visa_number = COALESCE(?, issued_visa_number),
      issue_date = COALESCE(?, issue_date),
      expiry_date = COALESCE(?, expiry_date),
      border_number = COALESCE(?, border_number),
      rejection_reason = COALESCE(?, rejection_reason),
      rejection_date = COALESCE(?, rejection_date),
      delivered_to = COALESCE(?, delivered_to),
      delivery_date = COALESCE(?, delivery_date),
      delivery_method = COALESCE(?, delivery_method),
      delivery_notes = COALESCE(?, delivery_notes),
      missing_docs = COALESCE(?, missing_docs),
      outward_date = COALESCE(?, outward_date),
      batch_number = COALESCE(?, batch_number),
      outward_voucher_no = COALESCE(?, outward_voucher_no),
      inward_date = COALESCE(?, inward_date),
      inward_note = COALESCE(?, inward_note),
      inward_status = COALESCE(?, inward_status),
      department = COALESCE(?, department),
      delivery_type = COALESCE(?, delivery_type),
      notes = CASE WHEN ? IS NOT NULL THEN COALESCE(notes, '') || '\n' || ? ELSE notes END
    WHERE id = ?
  `).run(
    status,
    issued_visa_number,
    issue_date,
    expiry_date,
    border_number,
    rejection_reason,
    rejection_date,
    delivered_to,
    delivery_date,
    delivery_method,
    delivery_notes,
    missing_docs,
    outward_date,
    batch_number,
    outward_voucher_no,
    inward_date,
    inward_note,
    inward_status,
    department,
    delivery_type,
    notes, notes,
    req.params.id
  );

  const updated = db.prepare("SELECT * FROM travel_visas WHERE id = ?").get(req.params.id) as any;

  try {
    const newSt = String(status || updated?.status || "");
    if (["approved", "issued", "ready", "completed", "delivered", "rejected", "جاهزة", "مؤشرة", "مسلمة للعميل", "مرفوضة"].includes(newSt)) {
      const cust: any = updated?.customer_id ? db.prepare("SELECT phone, email, name, nationality, country FROM customers WHERE id = ?").get(updated.customer_id) : null;
      const pax: any = updated?.passenger_id ? db.prepare("SELECT phone, email, name_ar, name_en, passport_number, nationality FROM travel_passengers WHERE id = ?").get(updated.passenger_id) : null;
      const recipientPhone = pax?.phone || "";
      const customerPhone = cust?.phone || "";
      if (recipientPhone || customerPhone) {
        triggerTravelNotificationEvent({
          event_trigger: "visa_ready",
          recipient_phone: recipientPhone,
          customer_phone: customerPhone,
          recipient_name: pax?.name_ar || pax?.name_en || "المسافر الكريم",
          customer_name: cust?.name || "",
          data: {
            customer_name: cust?.name || pax?.name_ar || "العميل الكريم",
            passenger_name: pax?.name_ar || pax?.name_en || cust?.name || "",
            nationality: pax?.nationality || cust?.nationality || "",
            passenger_nationality: pax?.nationality || "",
            customer_nationality: cust?.nationality || cust?.country || "",
            country: updated?.country || "",
            visa_type: updated?.visa_type || "تأشيرة",
            passport_no: pax?.passport_number || "---",
            visa_code: updated?.issued_visa_number || updated?.application_number || updated?.visa_number || `#VSA-${req.params.id}`,
            application_number: updated?.application_number || "",
            status: newSt,
            total_amount: updated?.selling_price || 0,
            currency: updated?.customer_currency || "SAR"
          },
          entity_type: "visa",
          entity_id: Number(req.params.id),
          sent_by: user.name,
          req_origin: getRequestOrigin(req)
        }).catch((e) => console.error("Visa status-action auto trigger error:", e));
      }
    }

    const isOutwardEvent =
      ["sent_to_embassy", "in_embassy", "في السفارة", "تم الإرسال للسفارة"].includes(newSt) ||
      Boolean(outward_date);
    if (
      isOutwardEvent ||
      ["under_process", "approved", "issued", "ready", "completed", "delivered", "rejected", "جاهزة", "مؤشرة", "مسلمة للعميل", "مرفوضة"].includes(newSt)
    ) {
      triggerEmbassyAutoNotification({
        visaId: Number(req.params.id),
        eventType: isOutwardEvent ? "outward" : "status_change",
        sentBy: user.name || user.username,
        reqOrigin: getRequestOrigin(req),
      }).catch((e) => console.error("Embassy auto trigger on status-action error:", e));
    }
  } catch (err) {
    console.error("Visa status-action notification error:", err);
  }

  res.json(updated);
});

router.delete("/travel/visas/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_visas_buses", "ليس لديك صلاحية حذف معاملات التأشيرات")) return;
  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : (typeof req.query?.reason === "string" ? req.query.reason : undefined);
    const archived = archiveEntityToRecycleBin({
      entityType: "visa",
      entityId: Number(req.params.id),
      userId: user.id,
      userName: user.name || user.username,
      reason,
    });
    res.json({
      ok: true,
      recycle_bin_id: archived.recycleBinId,
      expires_at: archived.expiresAt,
      message: "تم نقل معاملة التأشيرة إلى سلة المحذوفات بنجاح ويمكنك التراجع",
    });
  } catch (err: any) {
    res.status(err?.message?.includes("غير موجود") ? 404 : 400).json({ error: err?.message || "تعذر حذف معاملة التأشيرة" });
  }
});

// ==========================================
// UNIVERSAL SERVICE RETURNS & REFUNDS (فواتير مردود الخدمات ومردود المعاملات)
// ==========================================
router.get("/travel/service-returns", (req, res) => {
  const { service_type, customer_id, search, from_date, to_date } = req.query as any;
  let sql = `
    SELECT r.*, c.name as customer_official_name, c.phone as customer_phone
    FROM travel_service_returns r
    LEFT JOIN customers c ON c.id = r.customer_id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (service_type && service_type !== "all") {
    sql += ` AND r.service_type = ?`;
    params.push(service_type);
  }
  if (customer_id && customer_id !== "all") {
    sql += ` AND r.customer_id = ?`;
    params.push(customer_id);
  }
  if (from_date) {
    sql += ` AND r.return_date >= ?`;
    params.push(from_date);
  }
  if (to_date) {
    sql += ` AND r.return_date <= ?`;
    params.push(to_date);
  }
  if (search) {
    sql += ` AND (r.return_number LIKE ? OR r.original_service_ref LIKE ? OR r.customer_name LIKE ? OR r.statement LIKE ? OR r.passenger_name LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s, s, s);
  }
  sql += ` ORDER BY r.id DESC`;
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

// Auto-link Visas to Customers by matching passenger emails to customer emails
router.post("/travel/visas/auto-link-email", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }

  const { action, emailPayload } = req.body;
  const logs: string[] = [];
  let linkedCount = 0;

  if (action === "simulate" && emailPayload) {
    const { passenger_email, passenger_name, passport_number, visa_number, country, visa_type, cost_price, selling_price } = emailPayload;
    
    // Find or create passenger
    let passenger = db.prepare("SELECT * FROM travel_passengers WHERE email = ? OR passport_number = ?").get(passenger_email, passport_number) as any;
    if (!passenger) {
      const info = db.prepare(`
        INSERT INTO travel_passengers (name_ar, name_en, passport_number, email, phone)
        VALUES (?, ?, ?, ?, ?)
      `).run(passenger_name, passenger_name, passport_number, passenger_email, "0500000000");
      passenger = db.prepare("SELECT * FROM travel_passengers WHERE id = ?").get(info.lastInsertRowid);
      logs.push(`تم إنشاء سجل مسافر جديد: ${passenger_name} (${passenger_email})`);
      const host = `${req.protocol}://${req.get("host")}`;
      applyPassengerWhatsAppAutomation(passenger, host).catch(() => {});
    }

    // Match customer by email
    const customer = db.prepare("SELECT * FROM customers WHERE email = ?").get(passenger_email) as any;
    const customerId = customer ? customer.id : null;
    if (customer) {
      logs.push(`🎯 عثرنا على تطابق بريد الكتروني للعميل: ${customer.name} (${customer.email})`);
    } else {
      logs.push(`⚠️ لم نجد عميل مسجل بهذا البريد الإلكتروني في النظام. سيتم تسجيل التأشيرة غير مرتبطة.`);
    }

    const appNum = visa_number || `VSA-EML-${Date.now().toString().slice(-6)}`;
    const cost = Number(cost_price || 150);
    const sell = Number(selling_price || 300);
    const rem = sell;

    // Insert visa
    const stmt = db.prepare(`
      INSERT INTO travel_visas (
        visa_number, application_number, customer_id, passenger_id, country, visa_type, status,
        application_date, expected_travel_date, expiry_date, duration_days, cost_price, selling_price,
        paid_amount, remaining_balance, responsible_employee, payment_method, payment_status
      ) VALUES (?, ?, ?, ?, ?, ?, 'under_process', ?, ?, ?, 30, ?, ?, 0, ?, ?, 'credit', 'unpaid')
    `);

    const appDate = new Date().toISOString().slice(0, 10);
    const expDate = new Date();
    expDate.setDate(expDate.getDate() + 90);
    const expDateStr = expDate.toISOString().slice(0, 10);

    const info = stmt.run(
      appNum, appNum, customerId, passenger.id, country || "المملكة العربية السعودية", visa_type || "تأشيرة عمرة",
      appDate, appDate, expDateStr, cost, sell, rem, user.name
    );

    const visaId = Number(info.lastInsertRowid);
    logs.push(`✅ تم تسجيل التأشيرة رقم ${appNum} للمسافر ${passenger_name} في النظام.`);

    if (customerId) {
      linkedCount++;
      // Create journal entry
      try {
        const custAcc = getCustomerAccountCode(customerId);
        const lines = [
          { account_code: custAcc, debit: sell, credit: 0, description: `استحقاق رسوم تأشيرة عمرة تلقائي عبر البريد الإلكتروني` },
          { account_code: "43001", debit: 0, credit: sell, description: `ايرادات عمولة مبيعات معاملات التاشيرات - ربط آلي` }
        ];
        createDoubleEntryJournal(appDate, `قيد استحقاق تأشيرة ربط آلي - ${passenger_name}`, "visa", visaId, lines, { reference_no: appNum });
        logs.push(`📊 تم إنشاء قيد محاسبي مزدوج تلقائي للعميل ${customer.name} برصيد مدين ${sell} ريال على الحساب (${custAcc})`);
      } catch (err: any) {
        logs.push(`❌ خطأ محاسبي أثناء الربط: ${err.message}`);
      }

      // Record a simulated notification trigger
      try {
        db.prepare(`
          INSERT INTO travel_notifications (channel, recipient, message_body, status)
          VALUES ('whatsapp', ?, ?, 'sent')
        `).run(
          customer.phone || "0500000000",
          `مرحباً ${customer.name}، تم استلام تأشيرة العمرة الخاصة بالمسافر ${passenger_name} ورقم جواز السفر ${passport_number} من القنصلية، وتم ربطها تلقائياً بملفكم المالي وإدراج قيد الاستحقاق. شكراً لكم.`
        );
        logs.push(`📱 تم إرسال رسالة واتساب تلقائية للعميل لتأكيد ربط التأشيرة وإدراج استحقاقها المالي بنجاح!`);
      } catch (err: any) {
        console.error("Error creating notification:", err);
      }
    }
  } else {
    // Action: scan and match existing unlinked visas
    const unlinkedVisas = db.prepare(`
      SELECT v.id, v.visa_number, p.name_ar, p.email, p.passport_number, v.selling_price
      FROM travel_visas v
      JOIN travel_passengers p ON p.id = v.passenger_id
      WHERE v.customer_id IS NULL OR v.customer_id = 0
    `).all() as any[];

    logs.push(`🔍 جاري فحص عدد ${unlinkedVisas.length} تأشيرة غير مرتبطة بعميل في النظام...`);

    for (const v of unlinkedVisas) {
      if (v.email) {
        const customer = db.prepare("SELECT * FROM customers WHERE email = ?").get(v.email) as any;
        if (customer) {
          db.prepare("UPDATE travel_visas SET customer_id = ? WHERE id = ?").run(customer.id, v.id);
          linkedCount++;
          logs.push(`🎯 تم العثور على تطابق بريد إلكتروني: تم ربط التأشيرة ${v.visa_number} بالعميل [${customer.name}]`);

          // Create journal entry
          try {
            const custAcc = getCustomerAccountCode(customer.id);
            const appDate = new Date().toISOString().slice(0, 10);
            const lines = [
              { account_code: custAcc, debit: v.selling_price || 300, credit: 0, description: `استحقاق رسوم تأشيرة عمرة تلقائي عبر البريد الإلكتروني` },
              { account_code: "43001", debit: 0, credit: v.selling_price || 300, description: `ايرادات عمولة مبيعات معاملات التاشيرات - ربط آلي` }
            ];
            createDoubleEntryJournal(appDate, `قيد استحقاق تأشيرة ربط آلي - ${v.name_ar}`, "visa", v.id, lines, { reference_no: v.visa_number });
            logs.push(`📊 تم ترحيل التأثير المالي وتحديث دفتر الأستاذ للحساب المالي الفرعي (${custAcc}) برصيد ${v.selling_price || 300} ريال.`);
          } catch (err: any) {
            logs.push(`❌ خطأ في القيد المالي للتأشيرة ${v.visa_number}: ${err.message}`);
          }

          // Trigger simulated notification
          try {
            db.prepare(`
              INSERT INTO travel_notifications (channel, recipient, message_body, status)
              VALUES ('whatsapp', ?, ?, 'sent')
            `).run(
              customer.phone || "0500000000",
              `مرحباً ${customer.name}، تم ربط تأشيرة المسافر ${v.name_ar} رقم جواز ${v.passport_number} بملفكم المالي تلقائياً عبر مطابقة البريد الإلكتروني وتوثيق المعاملة قيود استحقاقها المالي.`
            );
          } catch {}
        }
      }
    }

    logs.push(`🏁 اكتمال عملية الفحص والربط التلقائي لملفات الوكلاء المعتمدين. تم ربط عدد (${linkedCount}) تأشيرة بنجاح.`);
  }

  res.json({ success: true, linkedCount, logs });
});

// Lookup available services to return (Visas, Flights, Bus Tickets, Hotels, Central Invoices)
router.get("/travel/services-lookup", (req, res) => {
  const { search, customer_id, service_type } = req.query as any;
  const results: any[] = [];

  // 1. Visas
  if (!service_type || service_type === "visa" || service_type === "all") {
    const visas = db.prepare(`
      SELECT v.id, v.visa_number, v.service_voucher_no, v.country, v.visa_type, v.selling_price, v.cost_price, v.customer_currency,
             v.application_date, v.status, c.id as customer_id, c.name as customer_name, p.name_ar as passenger_name
      FROM travel_visas v
      LEFT JOIN customers c ON c.id = v.customer_id
      LEFT JOIN travel_passengers p ON p.id = v.passenger_id
      WHERE v.status != 'cancelled' AND v.status != 'refunded'
      ORDER BY v.id DESC LIMIT 50
    `).all() as any[];

    for (const v of visas) {
      const voucherRef = v.service_voucher_no || `0${new Date().getFullYear()}/1921-${v.id}`;
      results.push({
        id: v.id,
        service_type: "visa",
        service_category_name: "تأشيرات ومعاملات",
        service_title: `معاملة تأشيرة ${v.country} (${v.visa_type})`,
        voucher_ref: voucherRef,
        customer_id: v.customer_id,
        customer_name: v.customer_name || "عميل عام",
        passenger_name: v.passenger_name || "",
        statement: `مقابل /معاملة جواز تأشيرة ${v.country} - ${v.visa_type}`,
        date: v.application_date,
        selling_price: v.selling_price || 0,
        cost_price: v.cost_price || 0,
        currency: v.customer_currency || "SAR"
      });
    }
  }

  // 2. Bus Tickets
  if (!service_type || service_type === "bus_ticket" || service_type === "all") {
    try {
      const bus = db.prepare(`
        SELECT b.id, b.ticket_number, b.origin_city, b.destination_city, b.selling_price, b.cost_price, b.departure_date,
               b.status, c.id as customer_id, c.name as customer_name, b.passenger_name
        FROM travel_bus_bookings b
        LEFT JOIN customers c ON c.id = b.customer_id
        WHERE b.status != 'cancelled' AND b.status != 'refunded'
        ORDER BY b.id DESC LIMIT 50
      `).all() as any[];

      for (const b of bus) {
        const voucherRef = `0${new Date().getFullYear()}/1921-${b.id + 10}`;
        results.push({
          id: b.id,
          service_type: "bus_ticket",
          service_category_name: "تذاكر نقل بري",
          service_title: `تذكرة باص ${b.origin_city} ⬅️ ${b.destination_city}`,
          voucher_ref: voucherRef,
          customer_id: b.customer_id,
          customer_name: b.customer_name || "عميل نقدي",
          passenger_name: b.passenger_name || "",
          statement: `مقابل /خدمة تذاكر سفر تذكرة سفر الى ${b.destination_city}`,
          date: b.departure_date,
          selling_price: b.selling_price || 0,
          cost_price: b.cost_price || 0,
          currency: "SAR"
        });
      }
    } catch {}
  }

  // 3. Flight Bookings
  if (!service_type || service_type === "flight_ticket" || service_type === "all") {
    try {
      const flights = db.prepare(`
        SELECT f.id, f.booking_number, f.pnr, f.ticket_number, f.origin_city, f.destination_city, f.selling_price, f.cost_price, f.departure_date,
               f.status, c.id as customer_id, c.name as customer_name, p.name_ar as passenger_name
        FROM travel_bookings f
        LEFT JOIN customers c ON c.id = f.customer_id
        LEFT JOIN travel_passengers p ON p.id = f.passenger_id
        WHERE f.status != 'cancelled' AND f.status != 'refunded'
        ORDER BY f.id DESC LIMIT 50
      `).all() as any[];

      for (const f of flights) {
        const voucherRef = `0${new Date().getFullYear()}/1921-${f.id + 20}`;
        results.push({
          id: f.id,
          service_type: "flight_ticket",
          service_category_name: "تذاكر طيران",
          service_title: `تذكرة طيران ${f.origin_city} ⬅️ ${f.destination_city} (PNR: ${f.pnr || '-'})`,
          voucher_ref: voucherRef,
          customer_id: f.customer_id,
          customer_name: f.customer_name || "عميل عام",
          passenger_name: f.passenger_name || "",
          statement: `مقابل /خدمة تذاكر طيران ${f.origin_city} إلى ${f.destination_city}`,
          date: f.departure_date,
          selling_price: f.selling_price || 0,
          cost_price: f.cost_price || 0,
          currency: "SAR"
        });
      }
    } catch {}
  }

  // 4. Central Invoices Items
  if (!service_type || service_type === "central_invoice" || service_type === "all") {
    try {
      const invs = db.prepare(`
        SELECT i.id, i.invoice_number, i.statement as invoice_stmt, i.grand_total, i.issue_date, i.currency,
               c.id as customer_id, c.name as customer_name
        FROM travel_invoices i
        LEFT JOIN customers c ON c.id = i.customer_id
        WHERE i.status != 'cancelled'
        ORDER BY i.id DESC LIMIT 50
      `).all() as any[];

      for (const inv of invs) {
        results.push({
          id: inv.id,
          service_type: "central_invoice",
          service_category_name: "فاتورة مبيعات مركزية",
          service_title: `فاتورة مبيعات رقم ${inv.invoice_number}`,
          voucher_ref: `0${new Date().getFullYear()}/1921-${inv.id + 50}`,
          customer_id: inv.customer_id,
          customer_name: inv.customer_name || "عميل",
          passenger_name: "",
          statement: inv.invoice_stmt || `مقابل /مبيعات خدمات فاتورة رقم ${inv.invoice_number}`,
          date: inv.issue_date,
          selling_price: inv.grand_total || 0,
          cost_price: 0,
          currency: inv.currency || "SAR"
        });
      }
    } catch {}
  }

  // Filter if search query passed
  let filtered = results;
  if (search) {
    const s = search.toLowerCase();
    filtered = results.filter(r =>
      (r.voucher_ref || "").toLowerCase().includes(s) ||
      (r.statement || "").toLowerCase().includes(s) ||
      (r.customer_name || "").toLowerCase().includes(s) ||
      (r.passenger_name || "").toLowerCase().includes(s) ||
      (r.service_title || "").toLowerCase().includes(s)
    );
  }
  if (customer_id && customer_id !== "all") {
    filtered = filtered.filter(r => String(r.customer_id) === String(customer_id));
  }

  res.json(filtered);
});

// Create Universal Service Return Invoice (فاتورة مردود خدمة / مردود معاملات)
router.post("/travel/service-returns", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_return", "ليس لديك صلاحية إنشاء فواتير مردود الخدمات")) return;

  const {
    return_number,
    original_service_ref,
    service_type,
    service_category_name,
    service_item_id,
    customer_id,
    customer_name,
    passenger_name,
    statement,
    return_date,
    currency,
    exchange_rate,
    original_amount,
    penalty_amount,
    agency_refund_fee,
    net_refund_amount,
    supplier_penalty,
    supplier_refund_amount,
    supplier_id,
    supplier_name,
    supplier_type,
    refund_method,
    debit_account_code,
    credit_account_code,
    reason,
    notes
  } = req.body;

  const currentYear = new Date().getFullYear();
  const countRet = (db.prepare("SELECT COUNT(*) as c FROM travel_service_returns").get() as any)?.c || 0;

  // Derive return number matching original sequence if original is 02026/1921-X -> return 02026/1941-X
  let retNum = return_number;
  if (!retNum) {
    if (original_service_ref && original_service_ref.includes("1921-")) {
      const suffix = original_service_ref.split("1921-")[1];
      retNum = `0${currentYear}/1941-${suffix}`;
    } else {
      retNum = `0${currentYear}/1941-${countRet + 1}`;
    }
  }

  const origAmt = Number(original_amount || 0);
  const penalty = Number(penalty_amount || 0);
  const agencyFee = Number(agency_refund_fee || 0);
  const netRefund = Number(net_refund_amount !== undefined ? net_refund_amount : Math.max(0, origAmt - penalty - agencyFee));

  const stmt = db.prepare(`
    INSERT INTO travel_service_returns (
      return_number, original_service_ref, service_type, service_category_name, service_item_id,
      customer_id, customer_name, passenger_name, statement, return_date, currency, exchange_rate,
      original_amount, penalty_amount, agency_refund_fee, net_refund_amount,
      supplier_penalty, supplier_refund_amount, supplier_id, supplier_name, supplier_type,
      refund_method, debit_account_code, credit_account_code, reason, notes,
      created_by_user_id, created_by_user_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    retNum,
    original_service_ref || null,
    service_type || 'general',
    service_category_name || 'مردود معاملات',
    service_item_id ? Number(service_item_id) : null,
    customer_id ? Number(customer_id) : null,
    customer_name || null,
    passenger_name || null,
    statement || `مردود/خدمة سفر مرجع ${original_service_ref || retNum}`,
    return_date || new Date().toISOString().slice(0, 10),
    currency || 'SAR',
    Number(exchange_rate || 1.0),
    origAmt,
    penalty,
    agencyFee,
    netRefund,
    Number(supplier_penalty || 0),
    Number(supplier_refund_amount || 0),
    supplier_id ? Number(supplier_id) : null,
    supplier_name || null,
    supplier_type || null,
    refund_method || 'credit_balance',
    debit_account_code || '41020',
    credit_account_code || '11100',
    reason || 'طلب العميل',
    notes || null,
    user.id,
    user.name
  );

  const returnId = info.lastInsertRowid;

  // Perform Double-Entry Accounting Journal
  try {
    const returnLines: any[] = [];
    const custAcc = getCustomerAccountCode(customer_id);
    const refundCreditAcc = refund_method === 'cash' ? '11100' : refund_method === 'bank' ? '11120' : custAcc;
    const returnDebitAcc = debit_account_code || '41020'; // حساب مردودات المبيعات والخدمات
    const retCur = currency || 'SAR';

    if (netRefund > 0) {
      returnLines.push(
        { account_code: returnDebitAcc, debit: netRefund, credit: 0, description: statement || `مردود خدمة ${original_service_ref || ''}`, currency: retCur },
        { account_code: refundCreditAcc, debit: 0, credit: netRefund, description: `تسوية رد مستحقات للعميل ${customer_name || ''} بموجب مردود ${retNum}`, currency: retCur }
      );
    }
    if (Number(supplier_refund_amount || 0) > 0 && supplier_id) {
      const suppAcc = getSupplierAccountCode(supplier_id);
      returnLines.push(
        { account_code: suppAcc, debit: 0, credit: Number(supplier_refund_amount), description: `تخفيض مستحقات المورد بموجب المردود ${retNum}`, currency: retCur },
        { account_code: "51000", debit: Number(supplier_refund_amount), credit: 0, description: `عكس تكلفة الخدمة المسترجعة من المورد`, currency: retCur }
      );
    }
    if (returnLines.length > 0) {
      const jEntryId = syncJournalEntryForSource({
        sourceType: "service_return",
        sourceId: Number(returnId),
        entryDate: return_date || new Date().toISOString().slice(0, 10),
        description: `قيد فاتورة مردود خدمة رقم ${retNum} (أصل الخدمة: ${original_service_ref || '-'})`,
        lines: returnLines,
        referenceNo: retNum,
        currency: retCur
      });
      if (jEntryId) {
        db.prepare("UPDATE travel_service_returns SET journal_entry_id = ? WHERE id = ?").run(jEntryId, returnId);
      }
    }
  } catch (err) {
    console.error("Failed to post journal entry for service return:", err);
  }

  // Update original service status to refunded / cancelled
  if (service_item_id && service_type) {
    try {
      if (service_type === "visa") {
        db.prepare("UPDATE travel_visas SET status = 'cancelled', notes = COALESCE(notes, '') || ? WHERE id = ?")
          .run(`\nتم كنسلة وإصدار مردود خدمة رقم ${retNum} بتاريخ ${return_date || new Date().toISOString().slice(0, 10)}`, service_item_id);
      } else if (service_type === "bus_ticket") {
        db.prepare("UPDATE travel_bus_bookings SET status = 'refunded', notes = COALESCE(notes, '') || ? WHERE id = ?")
          .run(` | تم إصدار مردود خدمة رقم ${retNum}`, service_item_id);
      } else if (service_type === "flight_ticket") {
        db.prepare("UPDATE travel_bookings SET status = 'refunded', notes = COALESCE(notes, '') || ? WHERE id = ?")
          .run(` | تم إصدار مردود خدمة رقم ${retNum}`, service_item_id);
      }
    } catch (e) {
      console.error("Failed to update status on refunded service item:", e);
    }
  }

  const created = db.prepare("SELECT * FROM travel_service_returns WHERE id = ?").get(returnId);
  res.status(201).json(created);
});

router.delete("/travel/service-returns/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_return", "ليس لديك صلاحية حذف فواتير مردود الخدمات")) return;

  const ret: any = db.prepare("SELECT * FROM travel_service_returns WHERE id = ?").get(req.params.id);
  if (!ret) {
    res.status(404).json({ error: "فاتورة المردود غير موجودة" });
    return;
  }

  if (ret.journal_entry_id) {
    try {
      db.prepare("DELETE FROM journal_entry_lines WHERE journal_entry_id = ?").run(ret.journal_entry_id);
      db.prepare("DELETE FROM journal_entries WHERE id = ?").run(ret.journal_entry_id);
    } catch {}
  }

  db.prepare("DELETE FROM travel_service_returns WHERE id = ?").run(req.params.id);
  res.status(204).send();
});

// ==========================================
// DETAILED STATEMENT REPORT MATCHING IMAGE 2 (كشف الحساب والتقارير المالية للخدمات والمردودات)
// Columns: البيان | نوع الحركة | رقم الخدمة/المرجع | التاريخ | مدين | دائن | الرصيد
// ==========================================
router.get("/travel/statement-report", (req, res) => {
  const { customer_id, from_date, to_date, service_type } = req.query as any;

  const transactions: any[] = [];

  // 1. Fetch Visas as Debit entries (خدمات اضافية / معاملات جوازات)
  try {
    let vSql = `
      SELECT v.id, v.service_voucher_no, v.country, v.visa_type, v.selling_price, v.customer_currency,
             v.application_date, v.status, v.notes, v.customer_statement,
             c.id as customer_id, c.name as customer_name, p.name_ar as passenger_name
      FROM travel_visas v
      LEFT JOIN customers c ON c.id = v.customer_id
      LEFT JOIN travel_passengers p ON p.id = v.passenger_id
      WHERE 1=1
    `;
    const vParams: any[] = [];
    if (customer_id && customer_id !== "all") { vSql += ` AND v.customer_id = ?`; vParams.push(customer_id); }
    if (from_date) { vSql += ` AND v.application_date >= ?`; vParams.push(from_date); }
    if (to_date) { vSql += ` AND v.application_date <= ?`; vParams.push(to_date); }

    const visas = db.prepare(vSql).all(...vParams) as any[];
    for (const v of visas) {
      const refNo = v.service_voucher_no || `0${new Date().getFullYear()}/1921-${v.id}`;
      const desc = v.customer_statement || `مقابل /معاملة جواز تأشيرة ${v.country || ''} ${v.visa_type || ''} ${v.passenger_name ? `(${v.passenger_name})` : ''}`.trim();
      transactions.push({
        id: `visa-${v.id}`,
        raw_date: v.application_date || "2026-01-01",
        date: formatDateDisplay(v.application_date),
        statement: desc,
        category_type: "خدمات اضافية",
        reference_no: refNo,
        debit: Number(v.selling_price || 0),
        credit: 0,
        currency: v.customer_currency || "SAR",
        customer_id: v.customer_id,
        customer_name: v.customer_name || "عميل عام",
        service_type: "visa"
      });
    }
  } catch (e) {}

  // 2. Fetch Bus Bookings as Debit entries
  try {
    let bSql = `
      SELECT b.id, b.ticket_number, b.origin_city, b.destination_city, b.selling_price, b.departure_date,
             c.id as customer_id, c.name as customer_name, b.passenger_name
      FROM travel_bus_bookings b
      LEFT JOIN customers c ON c.id = b.customer_id
      WHERE 1=1
    `;
    const bParams: any[] = [];
    if (customer_id && customer_id !== "all") { bSql += ` AND b.customer_id = ?`; bParams.push(customer_id); }
    if (from_date) { bSql += ` AND b.departure_date >= ?`; bParams.push(from_date); }
    if (to_date) { bSql += ` AND b.departure_date <= ?`; bParams.push(to_date); }

    const bus = db.prepare(bSql).all(...bParams) as any[];
    for (const b of bus) {
      const refNo = `0${new Date().getFullYear()}/1921-${b.id + 10}`;
      const desc = `مقابل /خدمة تذاكر سفر تذكرة سفر الى ${b.destination_city || 'مكه'}`.trim();
      transactions.push({
        id: `bus-${b.id}`,
        raw_date: b.departure_date || "2026-01-01",
        date: formatDateDisplay(b.departure_date),
        statement: desc,
        category_type: "خدمات اضافية",
        reference_no: refNo,
        debit: Number(b.selling_price || 0),
        credit: 0,
        currency: "SAR",
        customer_id: b.customer_id,
        customer_name: b.customer_name || "عميل نقدي",
        service_type: "bus_ticket"
      });
    }
  } catch (e) {}

  // 3. Fetch Service Returns as Credit entries (مردود معاملات / مردود خدمات)
  try {
    let rSql = `
      SELECT r.*, c.name as customer_official_name
      FROM travel_service_returns r
      LEFT JOIN customers c ON c.id = r.customer_id
      WHERE 1=1
    `;
    const rParams: any[] = [];
    if (customer_id && customer_id !== "all") { rSql += ` AND r.customer_id = ?`; rParams.push(customer_id); }
    if (from_date) { rSql += ` AND r.return_date >= ?`; rParams.push(from_date); }
    if (to_date) { rSql += ` AND r.return_date <= ?`; rParams.push(to_date); }

    const returns = db.prepare(rSql).all(...rParams) as any[];
    for (const r of returns) {
      transactions.push({
        id: `ret-${r.id}`,
        raw_date: r.return_date || "2026-01-01",
        date: formatDateDisplay(r.return_date),
        statement: r.statement || `مردود/خدمة تذاكر سفر`,
        category_type: r.service_category_name || "مردود معاملات",
        reference_no: r.return_number || `0${new Date().getFullYear()}/1941-${r.id}`,
        original_service_ref: r.original_service_ref,
        debit: 0,
        credit: Number(r.net_refund_amount || r.original_amount || 0),
        currency: r.currency || "SAR",
        customer_id: r.customer_id,
        customer_name: r.customer_official_name || r.customer_name || "عميل",
        service_type: r.service_type
      });
    }
  } catch (e) {}

  // Sort chronological
  transactions.sort((a, b) => new Date(a.raw_date).getTime() - new Date(b.raw_date).getTime());

  // Calculate cumulative balance
  let running = 0;
  let totalDebit = 0;
  let totalCredit = 0;

  const rowsWithBalance = transactions.map(t => {
    running += (t.debit - t.credit);
    totalDebit += t.debit;
    totalCredit += t.credit;
    return {
      ...t,
      balance: running
    };
  });

  res.json({
    transactions: rowsWithBalance,
    summary: {
      totalDebit,
      totalCredit,
      netBalance: running,
      count: rowsWithBalance.length
    }
  });
});

function formatDateDisplay(d?: string): string {
  if (!d) return "01/01/2026";
  try {
    const parts = d.split("-");
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return d;
  } catch {
    return d || "";
  }
}


// ==========================================
// 10. HOTELS BOOKING MANAGEMENT (حجوزات الفنادق ونظام الطرفين)
// ==========================================
router.get("/travel/hotels", (req, res) => {
  const { customer_id, search, status, payment_status, payment_method } = req.query as any;
  let sql = `
    SELECT h.*, 
           c.name as customer_name, c.phone as customer_phone, c.customer_type,
           p.name_ar as passenger_name_ar, p.name_en as passenger_name_en, p.passport_number as passenger_passport
    FROM travel_hotels h
    LEFT JOIN customers c ON c.id = h.customer_id
    LEFT JOIN travel_passengers p ON p.id = h.passenger_id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (customer_id) { sql += ` AND h.customer_id = ?`; params.push(customer_id); }
  if (status) { sql += ` AND h.status = ?`; params.push(status); }
  if (payment_status) { sql += ` AND h.payment_status = ?`; params.push(payment_status); }
  if (payment_method) { sql += ` AND h.payment_method = ?`; params.push(payment_method); }

  if (search) {
    sql += ` AND (
      h.booking_ref LIKE ? OR 
      h.voucher_number LIKE ? OR 
      h.hotel_name LIKE ? OR 
      h.city_country LIKE ? OR 
      h.guest_name LIKE ? OR 
      h.customer_statement LIKE ? OR 
      h.supplier_statement LIKE ? OR 
      c.name LIKE ? OR 
      p.name_ar LIKE ?
    )`;
    const s = `%${search}%`;
    params.push(s, s, s, s, s, s, s, s, s);
  }

  sql += ` ORDER BY h.id DESC`;
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

function formatArabicTravelError(err: any): string {
  const msg = String(err?.message || err || "");
  console.error("[Travel Arabic Error Handler]:", msg);

  if (msg.includes("has no column named")) {
    const match = msg.match(/has no column named (\w+)/);
    const col = match ? match[1] : "";
    ensureTravelHotelsColumns();
    return `تم تحديث حقل قاعدة البيانات (${col}) تلقائياً. يرجى الضغط على حفظ مرة أخرى لإتمام العملية بنجاح.`;
  }
  if (msg.includes("NOT NULL constraint failed: travel_visas.country")) {
    return "يرجى تحديد دولة وجهة التأشيرة المطلوبة.";
  }
  if (msg.includes("NOT NULL constraint failed")) {
    const match = msg.match(/NOT NULL constraint failed: (\w+)\.(\w+)/);
    const col = match ? match[2] : "";
    const colLabels: Record<string, string> = {
      country: "الدولة",
      hotel_name: "اسم الفندق",
      booking_ref: "مرجع الحجز",
      voucher_number: "رقم الفاوتشر",
      customer_id: "العميل",
      name_ar: "الاسم بالعربية"
    };
    return `يرجى استكمال الحقل الإلزامي المطلوب: (${colLabels[col] || col})`;
  }
  if (msg.includes("UNIQUE constraint failed")) {
    return "رقم المرجع أو السند مسجل مسبقاً في النظام. يرجى اختيار أو توليد رقم فريد.";
  }
  return "حدث خطأ أثناء حفظ بيانات الحجز الفندقي. يرجى مراجعة المدخلات والمحاولة مرة أخرى.";
}

router.post("/travel/hotels", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_hotels", "ليس لديك صلاحية إضافة حجوزات الفنادق")) return;

  ensureTravelHotelsColumns();

  try {
    const {
      booking_ref, voucher_number, confirmation_number,
      customer_id, customer_name, passenger_id, guest_name, guest_phone, guest_passport,
      hotel_db_id, hotel_name, country, city, city_country,
      check_in, check_out, room_type, nights, customer_days, supplier_days, rooms_count, guests_count, meal_plan,
      cost_price, selling_price, commission, profit,
      customer_currency, supplier_currency, commission_currency,
      customer_statement, supplier_statement, commission_statement,
      payment_method, payment_status, paid_amount, remaining_balance,
      supplier_payment_method, supplier_payment_status, supplier_paid_amount, supplier_remaining_balance,
      supplier_office_id, supplier_office_name, supplier_id, supplier_name,
      status, issue_date, notes
    } = req.body;

    const finalHotelName = hotel_name || (hotel_db_id ? `فندق #${hotel_db_id}` : "حجز فندقي عام");

    const ref = booking_ref || `HTL-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const vch = voucher_number || `VCH-${Math.floor(100000 + Math.random() * 900000)}`;
    const cost = Number(cost_price || 0);
    const sell = Number(selling_price || 0);
    const comm = Number(commission !== undefined ? commission : (sell - cost));
    const prof = Number(profit !== undefined ? profit : comm);
    const n = Number(nights || customer_days || 1);
    const cDays = Number(customer_days || n);
    const sDays = Number(supplier_days || n);
    const paid = Number(paid_amount !== undefined ? paid_amount : (payment_status === 'paid' ? sell : 0));
    const rem = Number(remaining_balance !== undefined ? remaining_balance : (sell - paid));
    const sPaid = Number(supplier_paid_amount !== undefined ? supplier_paid_amount : (supplier_payment_status === 'paid' ? cost : 0));
    const sRem = Number(supplier_remaining_balance !== undefined ? supplier_remaining_balance : (cost - sPaid));

    const stmt = db.prepare(`
      INSERT INTO travel_hotels (
        booking_ref, voucher_number, confirmation_number,
        customer_id, customer_name, passenger_id, guest_name, guest_phone, guest_passport,
        hotel_db_id, hotel_name, country, city, city_country,
        check_in, check_out, room_type, nights, customer_days, supplier_days, rooms_count, guests_count, meal_plan,
        cost_price, selling_price, commission, profit,
        customer_currency, supplier_currency, commission_currency,
        customer_statement, supplier_statement, commission_statement,
        payment_method, payment_status, paid_amount, remaining_balance,
        supplier_payment_method, supplier_payment_status, supplier_paid_amount, supplier_remaining_balance,
        supplier_office_id, supplier_office_name, supplier_id, supplier_name,
        status, issue_date, notes
      ) VALUES (
        ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?
      )
    `);

    const info = stmt.run(
      ref, vch, confirmation_number || null,
      customer_id || null, customer_name || null, passenger_id || null, guest_name || null, guest_phone || null, guest_passport || null,
      hotel_db_id || null, finalHotelName, country || null, city || null, city_country || `${city || ''}, ${country || ''}`,
      check_in || null, check_out || null, room_type || 'مزدوجة Double', n, cDays, sDays, Number(rooms_count || 1), Number(guests_count || 1), meal_plan || 'إفطار شامل (Bed & Breakfast)',
      cost, sell, comm, prof,
      customer_currency || 'SAR', supplier_currency || 'SAR', commission_currency || 'SAR',
      customer_statement || null, supplier_statement || null, commission_statement || null,
      payment_method || 'cash', payment_status || 'paid', paid, rem,
      supplier_payment_method || 'credit', supplier_payment_status || 'unpaid', sPaid, sRem,
      supplier_office_id || null, supplier_office_name || null, supplier_id || null, supplier_name || null,
      status || 'confirmed', issue_date || new Date().toISOString().slice(0, 10), notes || null
    );

    const newHtl = db.prepare("SELECT * FROM travel_hotels WHERE id = ?").get(info.lastInsertRowid);

    // Double entry accounting journal record
    try {
      const entryDate = issue_date || new Date().toISOString().slice(0, 10);
      const desc = customer_statement || `حجز فندق ${finalHotelName} - مرجع: ${ref}`;
      const custAcc = getCustomerAccountCode(customer_id);
      const suppAcc = getSupplierAccountCode(supplier_office_id || supplier_id || hotel_db_id || finalHotelName);
      const hotelBookingCur = customer_currency || supplier_currency || 'SAR';
      const lines = buildHotelJournalLines({
        sell, cost, custPayMethod: payment_method || 'cash',
        suppPayMethod: supplier_payment_method || 'credit',
        isSuppPaidCash: isCashOrBankMethod(supplier_payment_method || 'credit'),
        custAcc, suppAcc, revenueAcc: "42001", expenseAcc: "52000",
        custCur: customer_currency || hotelBookingCur, suppCur: supplier_currency || hotelBookingCur,
        custStmt: customer_statement || `حجز فندق ${finalHotelName} - مرجع: ${ref}`,
        suppStmt: supplier_statement || `تكلفة حجز فندق ${finalHotelName} - مرجع: ${ref}`
      });

      syncJournalEntryForSource({
        sourceType: "hotel",
        sourceId: Number(info.lastInsertRowid),
        entryDate,
        description: desc,
        lines,
        referenceNo: ref,
        currency: hotelBookingCur
      });
    } catch (err) {
      console.error("Journal entry error on hotel creation:", err);
    }

    // Trigger Hotel Booking WhatsApp notification respecting Notifications Hub settings
    try {
      const cust: any = customer_id ? db.prepare("SELECT phone, email, name FROM customers WHERE id = ?").get(customer_id) : null;
      const pax: any = passenger_id ? db.prepare("SELECT phone, email, name_ar, name_en FROM travel_passengers WHERE id = ?").get(passenger_id) : null;
      const recipientPhone = guest_phone || pax?.phone || "";
      const customerPhone = cust?.phone || "";
      if (recipientPhone || customerPhone) {
        triggerTravelNotificationEvent({
          event_trigger: "hotel_booking_voucher",
          recipient_phone: recipientPhone,
          customer_phone: customerPhone,
          recipient_name: guest_name || pax?.name_ar || "النزيل الكريم",
          customer_name: customer_name || cust?.name || "",
          data: {
            passenger_name: guest_name || pax?.name_ar || customer_name || cust?.name || "النزيل الكريم",
            customer_name: customer_name || cust?.name || "",
            hotel_name: finalHotelName,
            city: city || city_country || "---",
            country: country || "",
            check_in: check_in || "---",
            check_out: check_out || "---",
            nights: n,
            room_type: room_type || "مزدوجة",
            voucher_number: vch,
            confirmation_number: confirmation_number || ref,
            booking_ref: ref,
            total_amount: sell,
            currency: customer_currency || "SAR"
          },
          entity_type: "hotel",
          entity_id: Number(info.lastInsertRowid),
          sent_by: user.name,
          req_origin: getRequestOrigin(req)
        }).catch((e) => console.error("Hotel create auto trigger error:", e));
      }
    } catch (err) {
      console.error("Hotel create auto notification error:", err);
    }

    res.status(201).json(newHtl);
  } catch (err: any) {
    res.status(400).json({ error: formatArabicTravelError(err) });
  }
});

router.put("/travel/hotels/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_hotels", "ليس لديك صلاحية تعديل حجوزات الفنادق")) return;

  ensureTravelHotelsColumns();

  try {
    const {
      booking_ref, voucher_number, confirmation_number,
      customer_id, customer_name, passenger_id, guest_name, guest_phone, guest_passport,
      hotel_db_id, hotel_name, country, city, city_country,
      check_in, check_out, room_type, nights, customer_days, supplier_days, rooms_count, guests_count, meal_plan,
      cost_price, selling_price, commission, profit,
      customer_currency, supplier_currency, commission_currency,
      customer_statement, supplier_statement, commission_statement,
      payment_method, payment_status, paid_amount, remaining_balance,
      supplier_payment_method, supplier_payment_status, supplier_paid_amount, supplier_remaining_balance,
      supplier_office_id, supplier_office_name, supplier_id, supplier_name,
      status, issue_date, notes
    } = req.body;

    const finalHotelName = hotel_name || (hotel_db_id ? `فندق #${hotel_db_id}` : "حجز فندقي عام");

    const cost = Number(cost_price || 0);
    const sell = Number(selling_price || 0);
    const comm = Number(commission !== undefined ? commission : (sell - cost));
    const prof = Number(profit !== undefined ? profit : comm);
    const n = Number(nights || customer_days || 1);
    const cDays = Number(customer_days || n);
    const sDays = Number(supplier_days || n);
    const paid = Number(paid_amount !== undefined ? paid_amount : (payment_status === 'paid' ? sell : 0));
    const rem = Number(remaining_balance !== undefined ? remaining_balance : (sell - paid));
    const sPaid = Number(supplier_paid_amount !== undefined ? supplier_paid_amount : (supplier_payment_status === 'paid' ? cost : 0));
    const sRem = Number(supplier_remaining_balance !== undefined ? supplier_remaining_balance : (cost - sPaid));

    db.prepare(`
      UPDATE travel_hotels SET
        booking_ref=?, voucher_number=?, confirmation_number=?,
        customer_id=?, customer_name=?, passenger_id=?, guest_name=?, guest_phone=?, guest_passport=?,
        hotel_db_id=?, hotel_name=?, country=?, city=?, city_country=?,
        check_in=?, check_out=?, room_type=?, nights=?, customer_days=?, supplier_days=?, rooms_count=?, guests_count=?, meal_plan=?,
        cost_price=?, selling_price=?, commission=?, profit=?,
        customer_currency=?, supplier_currency=?, commission_currency=?,
        customer_statement=?, supplier_statement=?, commission_statement=?,
        payment_method=?, payment_status=?, paid_amount=?, remaining_balance=?,
        supplier_payment_method=?, supplier_payment_status=?, supplier_paid_amount=?, supplier_remaining_balance=?,
        supplier_office_id=?, supplier_office_name=?, supplier_id=?, supplier_name=?,
        status=?, issue_date=?, notes=?
      WHERE id=?
    `).run(
      booking_ref, voucher_number || null, confirmation_number || null,
      customer_id || null, customer_name || null, passenger_id || null, guest_name || null, guest_phone || null, guest_passport || null,
      hotel_db_id || null, finalHotelName, country || null, city || null, city_country || `${city || ''}, ${country || ''}`,
      check_in || null, check_out || null, room_type || 'مزدوجة Double', n, cDays, sDays, Number(rooms_count || 1), Number(guests_count || 1), meal_plan || 'إفطار شامل (Bed & Breakfast)',
      cost, sell, comm, prof,
      customer_currency || 'SAR', supplier_currency || 'SAR', commission_currency || 'SAR',
      customer_statement || null, supplier_statement || null, commission_statement || null,
      payment_method || 'cash', payment_status || 'paid', paid, rem,
      supplier_payment_method || 'credit', supplier_payment_status || 'unpaid', sPaid, sRem,
      supplier_office_id || null, supplier_office_name || null, supplier_id || null, supplier_name || null,
      status || 'confirmed', issue_date || new Date().toISOString().slice(0, 10), notes || null,
      req.params.id
    );

    const updated = db.prepare("SELECT * FROM travel_hotels WHERE id = ?").get(req.params.id);

    // Sync double entry journal on update
    try {
      const entryDate = issue_date || new Date().toISOString().slice(0, 10);
      const desc = customer_statement || `تعديل حجز فندق ${hotel_name || ''} - مرجع: ${booking_ref}`;
      const custAcc = getCustomerAccountCode(customer_id);
      const suppAcc = getSupplierAccountCode(supplier_office_id || supplier_id || hotel_db_id || hotel_name);
      const hotelBookingCur = supplier_currency || customer_currency || 'SAR';
      const lines = buildHotelJournalLines({
        sell, cost, custPayMethod: payment_method || 'cash',
        suppPayMethod: supplier_payment_method || 'credit',
        isSuppPaidCash: isCashOrBankMethod(supplier_payment_method || 'credit'),
        custAcc, suppAcc, revenueAcc: "42001", expenseAcc: "52000",
        custCur: customer_currency || hotelBookingCur, suppCur: supplier_currency || hotelBookingCur,
        custStmt: customer_statement || `تعديل حجز فندق ${finalHotelName} - مرجع: ${booking_ref}`,
        suppStmt: supplier_statement || `تكلفة حجز فندق ${finalHotelName} - مرجع: ${booking_ref}`
      });

      syncJournalEntryForSource({
        sourceType: "hotel",
        sourceId: Number(req.params.id),
        entryDate,
        description: desc,
        lines,
        referenceNo: booking_ref,
        currency: hotelBookingCur
      });
    } catch (err) {
      console.error("Journal entry error on hotel update:", err);
    }
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: formatArabicTravelError(err) });
  }
});

router.delete("/travel/hotels/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_hotels", "ليس لديك صلاحية حذف حجوزات الفنادق")) return;
  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : (typeof req.query?.reason === "string" ? req.query.reason : undefined);
    const archived = archiveEntityToRecycleBin({
      entityType: "hotel",
      entityId: Number(req.params.id),
      userId: user.id,
      userName: user.name || user.username,
      reason,
    });
    res.json({
      ok: true,
      recycle_bin_id: archived.recycleBinId,
      expires_at: archived.expiresAt,
      message: "تم نقل الحجز الفندقي إلى سلة المحذوفات بنجاح ويمكنك التراجع",
    });
  } catch (err: any) {
    res.status(err?.message?.includes("غير موجود") ? 404 : 400).json({ error: err?.message || "تعذر حذف الحجز الفندقي" });
  }
});

router.post("/travel/hotels/:id/confirm", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_hotels", "ليس لديك صلاحية تأكيد حجوزات الفنادق")) return;
  ensureTravelHotelsColumns();
  try {
    const current = db.prepare("SELECT * FROM travel_hotels WHERE id = ?").get(req.params.id) as any;
    if (!current) { res.status(404).json({ error: "الحجز غير موجود" }); return; }
    
    const conf = current.confirmation_number || `HTL-CONF-${Math.floor(10000 + Math.random() * 90000)}`;
    db.prepare("UPDATE travel_hotels SET status = 'confirmed', confirmation_number = ? WHERE id = ?").run(conf, req.params.id);
    const updated = db.prepare("SELECT * FROM travel_hotels WHERE id = ?").get(req.params.id) as any;

    try {
      const cust: any = updated?.customer_id ? db.prepare("SELECT phone, name FROM customers WHERE id = ?").get(updated.customer_id) : null;
      const pax: any = updated?.passenger_id ? db.prepare("SELECT phone, name_ar FROM travel_passengers WHERE id = ?").get(updated.passenger_id) : null;
      const recipientPhone = updated?.guest_phone || pax?.phone || "";
      const customerPhone = cust?.phone || "";
      if (recipientPhone || customerPhone) {
        triggerTravelNotificationEvent({
          event_trigger: "hotel_booking_voucher",
          recipient_phone: recipientPhone,
          customer_phone: customerPhone,
          recipient_name: updated?.guest_name || pax?.name_ar || "النزيل الكريم",
          customer_name: updated?.customer_name || cust?.name || "",
          data: {
            passenger_name: updated?.guest_name || pax?.name_ar || updated?.customer_name || cust?.name || "النزيل الكريم",
            customer_name: updated?.customer_name || cust?.name || "",
            hotel_name: updated?.hotel_name || "الفندق",
            city: updated?.city || updated?.city_country || "---",
            country: updated?.country || "",
            check_in: updated?.check_in || "---",
            check_out: updated?.check_out || "---",
            nights: updated?.nights || 1,
            room_type: updated?.room_type || "قياسية",
            voucher_number: updated?.voucher_number || updated?.booking_ref || "",
            confirmation_number: conf,
            booking_ref: updated?.booking_ref || "",
            total_amount: updated?.selling_price || 0,
            currency: updated?.customer_currency || "SAR"
          },
          entity_type: "hotel",
          entity_id: Number(req.params.id),
          sent_by: user.name,
          req_origin: getRequestOrigin(req)
        }).catch((e) => console.error("Hotel confirm auto trigger error:", e));
      }
    } catch {}

    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: formatArabicTravelError(err) });
  }
});

router.post("/travel/hotels/:id/issue", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_hotels", "ليس لديك صلاحية إصدار فوتشرات حجوزات الفنادق")) return;
  ensureTravelHotelsColumns();
  try {
    const current = db.prepare("SELECT * FROM travel_hotels WHERE id = ?").get(req.params.id) as any;
    if (!current) { res.status(404).json({ error: "الحجز غير موجود" }); return; }
    
    const vch = current.voucher_number || `VCH-${Math.floor(100000 + Math.random() * 900000)}`;
    const conf = current.confirmation_number || `HTL-CONF-${Math.floor(10000 + Math.random() * 90000)}`;
    const issueDate = current.issue_date || new Date().toISOString().slice(0, 10);
    db.prepare("UPDATE travel_hotels SET status = 'issued', voucher_number = ?, confirmation_number = ?, issue_date = ? WHERE id = ?")
      .run(vch, conf, issueDate, req.params.id);
    const updated = db.prepare("SELECT * FROM travel_hotels WHERE id = ?").get(req.params.id) as any;

    try {
      const cust: any = updated?.customer_id ? db.prepare("SELECT phone, name FROM customers WHERE id = ?").get(updated.customer_id) : null;
      const pax: any = updated?.passenger_id ? db.prepare("SELECT phone, name_ar FROM travel_passengers WHERE id = ?").get(updated.passenger_id) : null;
      const recipientPhone = updated?.guest_phone || pax?.phone || "";
      const customerPhone = cust?.phone || "";
      if (recipientPhone || customerPhone) {
        triggerTravelNotificationEvent({
          event_trigger: "hotel_booking_voucher",
          recipient_phone: recipientPhone,
          customer_phone: customerPhone,
          recipient_name: updated?.guest_name || pax?.name_ar || "النزيل الكريم",
          customer_name: updated?.customer_name || cust?.name || "",
          data: {
            passenger_name: updated?.guest_name || pax?.name_ar || updated?.customer_name || cust?.name || "النزيل الكريم",
            customer_name: updated?.customer_name || cust?.name || "",
            hotel_name: updated?.hotel_name || "الفندق",
            city: updated?.city || updated?.city_country || "---",
            country: updated?.country || "",
            check_in: updated?.check_in || "---",
            check_out: updated?.check_out || "---",
            nights: updated?.nights || 1,
            room_type: updated?.room_type || "قياسية",
            voucher_number: vch,
            confirmation_number: conf,
            booking_ref: updated?.booking_ref || "",
            total_amount: updated?.selling_price || 0,
            currency: updated?.customer_currency || "SAR"
          },
          entity_type: "hotel",
          entity_id: Number(req.params.id),
          sent_by: user.name,
          req_origin: getRequestOrigin(req)
        }).catch((e) => console.error("Hotel issue auto trigger error:", e));
      }
    } catch {}

    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: formatArabicTravelError(err) });
  }
});


// ==========================================
// 11. CONTACT LOGS (سجل التواصل)
// ==========================================
router.get("/travel/contact-logs", (req, res) => {
  const { customer_id } = req.query;
  if (!customer_id) { res.json([]); return; }
  const rows = db.prepare("SELECT * FROM travel_contact_logs WHERE customer_id = ? ORDER BY id DESC").all(customer_id);
  res.json(rows);
});

router.post("/travel/contact-logs", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }

  const { customer_id, contact_type, summary } = req.body;
  if (!customer_id || !summary) {
    res.status(400).json({ error: "العميل والملخص مطلوبان" });
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO travel_contact_logs (customer_id, contact_type, summary, user_name)
    VALUES (?, ?, ?, ?)
  `);
  const info = stmt.run(customer_id, contact_type || 'اتصال', summary, user.name);
  const newLog = db.prepare("SELECT * FROM travel_contact_logs WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json(newLog);
});


// ==========================================
// 12. DETAILED CLIENT PROFILE (ملف العميل الموحد)
// ==========================================
router.get("/travel/customer-profile/:id", (req, res) => {
  const custId = req.params.id;

  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(custId) as any;
  if (!customer) {
    res.status(404).json({ error: "العميل غير موجود" });
    return;
  }

  const isAgency = customer.affiliation_type === 'agency';
  let totalSales = 0;
  let totalPaid = 0;
  let dueAmount = 0;

  // If agency affiliated, the financial balance is 0 for the customer as an independent entity
  // The financial power lies with the office account.
  if (!isAgency) {
    const bkSales = db.prepare("SELECT COALESCE(SUM(selling_price), 0) as s, COALESCE(SUM(paid_amount), 0) as p FROM travel_bookings WHERE customer_id = ?").get(custId) as any;
    const vsSales = db.prepare("SELECT COALESCE(SUM(selling_price), 0) as s, COALESCE(SUM(paid_amount), 0) as p FROM travel_visas WHERE customer_id = ?").get(custId) as any;
    const htSales = db.prepare("SELECT COALESCE(SUM(selling_price), 0) as s, COALESCE(SUM(paid_amount), 0) as p FROM travel_hotels WHERE customer_id = ?").get(custId) as any;
    
    totalSales = (bkSales?.s || 0) + (vsSales?.s || 0) + (htSales?.s || 0);
    totalPaid = (bkSales?.p || 0) + (vsSales?.p || 0) + (htSales?.p || 0);
    dueAmount = totalSales - totalPaid;
  }

  const passengers = db.prepare("SELECT * FROM travel_passengers WHERE customer_id = ? ORDER BY id DESC").all(custId);
  const bookings = db.prepare(`
    SELECT b.*, p.name_ar as passenger_name
    FROM travel_bookings b
    LEFT JOIN travel_passengers p ON p.id = b.passenger_id
    WHERE b.customer_id = ? ORDER BY b.id DESC
  `).all(custId);

  const visas = db.prepare(`
    SELECT v.*, p.name_ar as passenger_name
    FROM travel_visas v
    LEFT JOIN travel_passengers p ON p.id = v.passenger_id
    WHERE v.customer_id = ? ORDER BY v.id DESC
  `).all(custId);

  const hotels = db.prepare(`
    SELECT h.*, p.name_ar as passenger_name
    FROM travel_hotels h
    LEFT JOIN travel_passengers p ON p.id = h.passenger_id
    WHERE h.customer_id = ? ORDER BY h.id DESC
  `).all(custId);

  const documents = db.prepare(`
    SELECT d.*, p.name_ar as passenger_name
    FROM travel_documents d
    LEFT JOIN travel_passengers p ON p.id = d.passenger_id
    WHERE d.customer_id = ? ORDER BY d.id DESC
  `).all(custId);

  const contactLogs = db.prepare("SELECT * FROM travel_contact_logs WHERE customer_id = ? ORDER BY id DESC").all(custId);

  res.json({
    customer,
    passengers,
    bookings,
    visas,
    hotels,
    documents,
    contactLogs,
    summary: {
      totalBookingsCount: bookings.length,
      totalVisasCount: visas.length,
      totalHotelsCount: hotels.length,
      totalSales,
      paidAmount: totalPaid,
      dueAmount,
      isAgencyAffiliated: isAgency,
      officeAccountCode: customer.account_code
    }
  });
});


// ==========================================
// 7. COMPREHENSIVE TRAVEL DASHBOARD KPIS & CHARTS
// ==========================================
router.get("/travel/dashboard-stats", (_req, res) => {
  const today = getBusinessDate("travel");
  const monthStart = today.slice(0, 7) + "-01";
  const primaryCurrency = getSystemPrimaryCurrency();

  // 1. Safe and Bank Balances converted to primary currency
  const activeSafes = db.prepare("SELECT balance, currency FROM safes WHERE active=1").all() as any[];
  const totalSafeBalance = activeSafes.reduce((sum, s) => {
    return sum + convertCurrency(s.balance || 0, s.currency || primaryCurrency, primaryCurrency);
  }, 0);

  // 2. Today sales & bookings grouped by currency before conversion
  const todayGrouped = db.prepare(`
    SELECT currency,
           COUNT(*) as cnt,
           COALESCE(SUM(selling_price), 0) as sales,
           COALESCE(SUM(commission), 0) as commission
    FROM travel_bookings
    WHERE COALESCE(NULLIF(issue_date,''), substr(created_at, 1, 10)) = ?
    GROUP BY currency
  `).all(today) as any[];
  const todayBookingsCount = todayGrouped.reduce((sum, g) => sum + Number(g.cnt || 0), 0);
  const todaySales = todayGrouped.reduce((sum, g) => sum + convertCurrency(g.sales || 0, g.currency || primaryCurrency, primaryCurrency), 0);
  const todayCommission = todayGrouped.reduce((sum, g) => sum + convertCurrency(g.commission || 0, g.currency || primaryCurrency, primaryCurrency), 0);
  void todayCommission;

  // 3. Month sales & commission grouped by currency before conversion
  const monthGrouped = db.prepare(`
    SELECT currency,
           COALESCE(SUM(selling_price), 0) as sales,
           COALESCE(SUM(commission), 0) as commission
    FROM travel_bookings
    WHERE COALESCE(NULLIF(issue_date,''), substr(created_at, 1, 10)) >= ?
    GROUP BY currency
  `).all(monthStart) as any[];
  const monthSales = monthGrouped.reduce((sum, g) => sum + convertCurrency(g.sales || 0, g.currency || primaryCurrency, primaryCurrency), 0);
  const monthCommission = monthGrouped.reduce((sum, g) => sum + convertCurrency(g.commission || 0, g.currency || primaryCurrency, primaryCurrency), 0);

  // 4. Expenses grouped by currency before conversion
  let monthExpensesTotal = 0;
  try {
    const monthExpenses = db.prepare("SELECT currency, COALESCE(SUM(amount), 0) as total FROM expenses WHERE expense_date >= ? GROUP BY currency").all(monthStart) as any[];
    monthExpensesTotal = monthExpenses.reduce((sum, e) => sum + convertCurrency(e.total || 0, e.currency || primaryCurrency, primaryCurrency), 0);
  } catch {}

  // 5. Travel & Service Counts
  const ticketCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_bookings WHERE service_type='flight' AND (status='issued' OR status='confirmed')").get() as any;
  const cancelledTicketCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_bookings WHERE status='cancelled'").get() as any;
  const visaCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_visas").get() as any;
  const hotelCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_hotels").get() as any;
  const customerCount = db.prepare("SELECT COUNT(*) as cnt FROM customers").get() as any;
  const passengerCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_passengers").get() as any;
  let busCount = { cnt: 0 };
  try {
    busCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_bus_bookings").get() as any;
  } catch (e) {
    try {
      busCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_bookings WHERE service_type='bus'").get() as any;
    } catch (e2) {}
  }
  let refundCount = { cnt: 0 };
  try {
    refundCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_service_returns").get() as any;
  } catch (e) {
    try {
      refundCount = db.prepare("SELECT COUNT(*) as cnt FROM returns").get() as any;
    } catch (e2) {}
  }

  // 6. Due from customers grouped by currency before conversion
  const debtGrouped = db.prepare("SELECT currency, COALESCE(SUM(selling_price), 0) as total FROM travel_bookings WHERE payment_status='unpaid' OR payment_status='partial' GROUP BY currency").all() as any[];
  const customerDebts = debtGrouped.reduce((sum, b) => sum + convertCurrency(b.total || 0, b.currency || primaryCurrency, primaryCurrency), 0);

  // 7. Recharts: Sales by Airline aggregated in SQL before currency conversion
  const rawAirlineStats = db.prepare(`
    SELECT airline_supplier as name, currency, COUNT(*) as cnt, COALESCE(SUM(selling_price), 0) as total
    FROM travel_bookings
    WHERE airline_supplier IS NOT NULL AND airline_supplier != ''
    GROUP BY airline_supplier, currency
  `).all() as any[];
  const airlineMap = new Map<string, { count: number; value: number }>();
  for (const b of rawAirlineStats) {
    const curVal = airlineMap.get(b.name) || { count: 0, value: 0 };
    curVal.count += Number(b.cnt || 0);
    curVal.value += convertCurrency(b.total || 0, b.currency || primaryCurrency, primaryCurrency);
    airlineMap.set(b.name, curVal);
  }
  const airlineStats = Array.from(airlineMap.entries())
    .map(([name, d]) => ({ name, count: d.count, value: Math.round(d.value * 100) / 100 }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);

  // 8. Recharts: Top Destinations
  const destStats = db.prepare(`
    SELECT destination_city as name, COUNT(*) as count
    FROM travel_bookings
    WHERE destination_city IS NOT NULL AND destination_city != ''
    GROUP BY destination_city ORDER BY count DESC LIMIT 6
  `).all();

  // 9. Recharts: Sales by Service Type aggregated in SQL before currency conversion
  const rawServiceStats = db.prepare(`
    SELECT COALESCE(NULLIF(service_type, ''), 'أخرى') as name, currency, COUNT(*) as cnt, COALESCE(SUM(selling_price), 0) as total
    FROM travel_bookings
    GROUP BY COALESCE(NULLIF(service_type, ''), 'أخرى'), currency
  `).all() as any[];
  const serviceMap = new Map<string, { count: number; value: number }>();
  for (const b of rawServiceStats) {
    const sName = b.name || "أخرى";
    const curVal = serviceMap.get(sName) || { count: 0, value: 0 };
    curVal.count += Number(b.cnt || 0);
    curVal.value += convertCurrency(b.total || 0, b.currency || primaryCurrency, primaryCurrency);
    serviceMap.set(sName, curVal);
  }
  const serviceTypeStats = Array.from(serviceMap.entries()).map(([name, d]) => ({
    name,
    count: d.count,
    value: Math.round(d.value * 100) / 100
  }));

  // 10. Recharts: Flight Performance Stats (Active, Confirmed, Cancelled, Pending)
  const activeFlightsCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_bookings WHERE service_type='flight' AND (status='issued' OR status='confirmed' OR status='active')").get() as any;
  const cancelledFlightsCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_bookings WHERE service_type='flight' AND status='cancelled'").get() as any;
  const confirmedFlightsCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_bookings WHERE service_type='flight' AND (status='confirmed' OR status='issued')").get() as any;
  const pendingFlightsCount = db.prepare("SELECT COUNT(*) as cnt FROM travel_bookings WHERE service_type='flight' AND (status='pending' OR status='under_process')").get() as any;

  const flightPerformance = [
    { name: "مؤكدة / مصدرة", count: confirmedFlightsCount?.cnt || 0, color: "#10b981" },
    { name: "نشطة", count: activeFlightsCount?.cnt || 0, color: "#3b82f6" },
    { name: "قيد الانتظار", count: pendingFlightsCount?.cnt || 0, color: "#f59e0b" },
    { name: "ملغاة", count: cancelledFlightsCount?.cnt || 0, color: "#ef4444" },
  ];

  // Smart Alerts (bounded to 200 to stay fast over years of history)
  const expiringPassports = db.prepare(`
    SELECT id, name_ar, name_en, passport_number, passport_expiry_date, nationality, phone, email, visa_type
    FROM travel_passengers
    WHERE passport_expiry_date IS NOT NULL 
      AND passport_expiry_date != '' 
      AND passport_expiry_date <= date('now', '+6 months')
    ORDER BY passport_expiry_date ASC
    LIMIT 200
  `).all();

  const pendingVisas = db.prepare(`
    SELECT v.*, c.name as customer_name, c.phone as customer_phone, p.name_ar as passenger_name, p.name_en as passenger_name_en, p.passport_number as passenger_passport
    FROM travel_visas v
    LEFT JOIN customers c ON c.id = v.customer_id
    LEFT JOIN travel_passengers p ON p.id = v.passenger_id
    WHERE v.status = 'under_process' OR v.status = 'pending_docs' OR v.status = 'pending'
    ORDER BY v.created_at DESC
    LIMIT 200
  `).all();

  const upcomingFlights = db.prepare(`
    SELECT b.*, c.name as customer_name, c.phone as customer_phone, p.name_ar as passenger_name, p.name_en as passenger_name_en, p.passport_number as passenger_passport
    FROM travel_bookings b
    LEFT JOIN customers c ON c.id = b.customer_id
    LEFT JOIN travel_passengers p ON p.id = b.passenger_id
    WHERE (b.departure_date >= date('now') AND b.departure_date <= date('now', '+7 days'))
       OR (b.status = 'confirmed' AND b.departure_date >= date('now'))
    ORDER BY b.departure_date ASC, b.departure_time ASC
    LIMIT 200
  `).all();

  res.json({
    primaryCurrency,
    kpis: {
      todaySales: Math.round(todaySales * 100) / 100,
      todayBookings: todayBookingsCount,
      monthSales: Math.round(monthSales * 100) / 100,
      monthCommission: Math.round(monthCommission * 100) / 100,
      netProfit: Math.round((monthCommission - monthExpensesTotal) * 100) / 100,
      monthExpenses: Math.round(monthExpensesTotal * 100) / 100,
      safeBalance: Math.round(totalSafeBalance * 100) / 100,
      issuedTickets: ticketCount?.cnt || 0,
      cancelledTickets: cancelledTicketCount?.cnt || 0,
      visaTransactions: visaCount?.cnt || 0,
      hotelBookings: hotelCount?.cnt || 0,
      customersCount: customerCount?.cnt || 0,
      passengersCount: passengerCount?.cnt || 0,
      busBookingsCount: busCount?.cnt || 0,
      refundsCount: refundCount?.cnt || 0,
      customerDebts: Math.round(customerDebts * 100) / 100
    },
    charts: {
      airlineStats,
      destStats,
      serviceTypeStats,
      flightPerformance
    },
    alerts: {
      expiringPassports,
      pendingVisas,
      upcomingFlights
    }
  });
});

// ==========================================
// 14. TRAVEL PARTNER & DELEGATED OFFICES (المكاتب المفوضة والوكلاء الشركاء)
// ==========================================
router.get("/travel/partner-offices", (req, res) => {
  const { search, office_type, active } = req.query;
  let sql = `SELECT * FROM travel_partner_offices WHERE 1=1`;
  const params: any[] = [];
  if (active !== undefined && active !== "all") {
    sql += ` AND active = ?`;
    params.push(active === "true" || active === "1" ? 1 : 0);
  }
  if (office_type && office_type !== "all") {
    sql += ` AND office_type = ?`;
    params.push(office_type);
  }
  if (search) {
    sql += ` AND (name LIKE ? OR name_en LIKE ? OR phone LIKE ? OR city LIKE ? OR contact_person LIKE ?)`;
    const s = `%${search}%`;
    params.push(s, s, s, s, s);
  }
  sql += ` ORDER BY id ASC`;
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.post("/travel/partner-offices", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_travel_customers", "ليس لديك صلاحية إضافة المكاتب والوكلاء الشركاء")) return;

  const { name, name_en, office_type, city, phone, email, contact_person, commission_rate, notes } = req.body;
  if (!name || !name.trim()) {
    res.status(400).json({ error: "اسم المكتب مطلوب" });
    return;
  }

  const cleanName = name.trim();

  // Create account in Chart of Accounts under 11200 (الذمم المدينة - مكاتب ووكلاء وشركاء)
  const getNextSubCode = () => {
    const rows = db.prepare("SELECT code FROM accounts WHERE code LIKE '112%' AND code != '11200'").all() as { code: string }[];
    let maxNum = 11200;
    for (const r of rows) {
      const num = parseInt(r.code, 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
    let cand = maxNum + 1;
    while (db.prepare("SELECT id FROM accounts WHERE code = ?").get(String(cand))) {
      cand++;
    }
    return String(cand);
  };

  const accountCode = getNextSubCode();
  try {
    db.prepare(`
      INSERT INTO accounts (code, name, type, parent_code, balance, active, is_parent, auto_add, level)
      VALUES (?, ?, 'asset', '11200', 0, 1, 0, 1, 3)
    `).run(accountCode, cleanName);
  } catch (err) {
    console.error("Error creating account for partner office:", err);
  }

  const stmt = db.prepare(`
    INSERT INTO travel_partner_offices (name, name_en, office_type, city, phone, email, contact_person, commission_rate, notes, account_code, active, whatsapp_number, license_number, license_expiry, covered_countries, accepted_currencies)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    cleanName, name_en || null, office_type || 'partner_agency', city || null, phone || null, email || null,
    contact_person || null, Number(commission_rate || 0), notes || null, accountCode,
    req.body.whatsapp_number || phone || null, req.body.license_number || null, req.body.license_expiry || null,
    req.body.covered_countries || null, req.body.accepted_currencies || 'SAR,USD,YER'
  );

  const created = db.prepare("SELECT * FROM travel_partner_offices WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json(created);
});

router.put("/travel/partner-offices/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_travel_customers", "ليس لديك صلاحية تعديل المكاتب والوكلاء الشركاء")) return;

  const { name, name_en, office_type, city, phone, email, contact_person, commission_rate, notes, active, whatsapp_number, license_number, license_expiry, covered_countries, accepted_currencies } = req.body;
  const cleanName = name ? name.trim() : null;

  const existingOff = db.prepare("SELECT * FROM travel_partner_offices WHERE id = ?").get(req.params.id) as any;
  if (existingOff && existingOff.account_code && cleanName) {
    try {
      db.prepare("UPDATE accounts SET name = ? WHERE code = ?").run(cleanName, existingOff.account_code);
    } catch {}
  }

  db.prepare(`
    UPDATE travel_partner_offices SET
      name=?, name_en=?, office_type=?, city=?, phone=?, email=?, contact_person=?, commission_rate=?, notes=?, active=?,
      whatsapp_number=?, license_number=?, license_expiry=?, covered_countries=?, accepted_currencies=?
    WHERE id=?
  `).run(
    cleanName || name, name_en || null, office_type || 'partner_agency', city || null, phone || null, email || null,
    contact_person || null, Number(commission_rate || 0), notes || null, active !== undefined ? (active ? 1 : 0) : 1,
    whatsapp_number !== undefined ? whatsapp_number : (existingOff?.whatsapp_number || null),
    license_number !== undefined ? license_number : (existingOff?.license_number || null),
    license_expiry !== undefined ? license_expiry : (existingOff?.license_expiry || null),
    covered_countries !== undefined ? covered_countries : (existingOff?.covered_countries || null),
    accepted_currencies !== undefined ? accepted_currencies : (existingOff?.accepted_currencies || 'SAR,USD,YER'),
    req.params.id
  );

  const updated = db.prepare("SELECT * FROM travel_partner_offices WHERE id = ?").get(req.params.id);
  res.json(updated);
});

router.delete("/travel/partner-offices/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_travel_customers", "ليس لديك صلاحية حذف المكاتب والوكلاء الشركاء")) return;
  db.prepare("DELETE FROM travel_partner_offices WHERE id = ?").run(req.params.id);
  res.status(204).send();
});

// ─────────────────────────────────────────────────────────────────────────────
// EMBASSIES & CONSULATES CRUD API (قاعدة بيانات السفارات والقنصليات وبوابات التأشيرات)
// ─────────────────────────────────────────────────────────────────────────────
router.get("/travel/embassies", (req, res) => {
  ensureTravelEmbassiesTable();
  const { search, country } = req.query;
  let sql = "SELECT * FROM travel_embassies WHERE active = 1";
  const params: any[] = [];
  if (country) {
    sql += " AND country = ?";
    params.push(country);
  }
  if (search) {
    sql += " AND (name LIKE ? OR country LIKE ? OR city LIKE ? OR contact_person LIKE ?)";
    const s = `%${search}%`;
    params.push(s, s, s, s);
  }
  sql += " ORDER BY id ASC";
  const list = db.prepare(sql).all(...params);
  res.json(list);
});

router.post("/travel/embassies", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_visas_buses", "ليس لديك صلاحية إضافة السفارات والقنصليات")) return;
  ensureTravelEmbassiesTable();

  const {
    name, country, city, embassy_type, phone, whatsapp_number, email,
    website_url, portal_url, address, contact_person, working_hours,
    required_documents, visa_fees, processing_days, notes, account_code
  } = req.body;

  if (!name || !String(name).trim()) {
    res.status(400).json({ error: "يرجى إدخال اسم السفارة أو القنصلية" });
    return;
  }
  if (!country || !String(country).trim()) {
    res.status(400).json({ error: "يرجى تحديد الدولة التابعة لها السفارة" });
    return;
  }

  let finalAccountCode = account_code;
  if (!finalAccountCode) {
    const getNextLiabilitySubCode = () => {
      const rows = db.prepare("SELECT code FROM accounts WHERE code LIKE '211%' AND code != '21100'").all() as { code: string }[];
      let maxNum = 21100;
      for (const r of rows) {
        const num = parseInt(r.code, 10);
        if (!isNaN(num) && num > maxNum) {
          maxNum = num;
        }
      }
      let cand = maxNum + 1;
      while (db.prepare("SELECT id FROM accounts WHERE code = ?").get(String(cand))) {
        cand++;
      }
      return String(cand);
    };
    finalAccountCode = getNextLiabilitySubCode();
    try {
      db.prepare(`
        INSERT INTO accounts (code, name, type, parent_code, balance, active, is_parent, auto_add, level)
        VALUES (?, ?, 'liability', '21100', 0, 1, 0, 1, 2)
      `).run(finalAccountCode, `سفارة / قنصلية - ${String(name).trim()}`);
    } catch (e) {}
  }

  const stmt = db.prepare(`
    INSERT INTO travel_embassies (
      name, country, city, embassy_type, phone, whatsapp_number, email,
      website_url, portal_url, address, contact_person, working_hours,
      required_documents, visa_fees, processing_days, account_code, notes, active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  const info = stmt.run(
    String(name).trim(), String(country).trim(), city || null, embassy_type || 'embassy',
    phone || null, whatsapp_number || phone || null, email || null,
    website_url || null, portal_url || null, address || null, contact_person || null, working_hours || null,
    required_documents || null, Number(visa_fees || 0), Number(processing_days || 7), finalAccountCode || null, notes || null
  );

  const created = db.prepare("SELECT * FROM travel_embassies WHERE id = ?").get(info.lastInsertRowid);
  recordAuditLog({
    userId: user.id,
    userName: user.name,
    action: "إضافة سفارة / قنصلية",
    actionType: "create",
    entityType: "travel_embassy",
    entityId: Number(info.lastInsertRowid),
    details: `إضافة سفارة/قنصلية: ${name}`,
    newData: created
  });
  res.status(201).json(created);
});

router.put("/travel/embassies/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_visas_buses", "ليس لديك صلاحية تعديل السفارات والقنصليات")) return;
  ensureTravelEmbassiesTable();

  const {
    name, country, city, embassy_type, phone, whatsapp_number, email,
    website_url, portal_url, address, contact_person, working_hours,
    required_documents, visa_fees, processing_days, notes, active, account_code
  } = req.body;

  db.prepare(`
    UPDATE travel_embassies SET
      name = ?, country = ?, city = ?, embassy_type = ?, phone = ?, whatsapp_number = ?, email = ?,
      website_url = ?, portal_url = ?, address = ?, contact_person = ?, working_hours = ?,
      required_documents = ?, visa_fees = ?, processing_days = ?, account_code = ?, notes = ?, active = ?
    WHERE id = ?
  `).run(
    name, country, city || null, embassy_type || 'embassy', phone || null, whatsapp_number || null, email || null,
    website_url || null, portal_url || null, address || null, contact_person || null, working_hours || null,
    required_documents || null, Number(visa_fees || 0), Number(processing_days || 7), account_code || null, notes || null,
    active !== undefined ? (active ? 1 : 0) : 1,
    req.params.id
  );

  const updated = db.prepare("SELECT * FROM travel_embassies WHERE id = ?").get(req.params.id);
  res.json(updated);
});

router.delete("/travel/embassies/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_visas_buses", "ليس لديك صلاحية حذف السفارات والقنصليات")) return;
  db.prepare("UPDATE travel_embassies SET active = 0 WHERE id = ?").run(req.params.id);
  res.status(204).send();
});

// ─────────────────────────────────────────────────────────────────────────────
// VISA WHATSAPP INTEGRATION (4WhatsApp Gateway & Direct Chat for Customer/Embassy/Office)
// ─────────────────────────────────────────────────────────────────────────────
router.post("/travel/visas/:id/send-whatsapp", async (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }

  ensureTravelVisasColumns();
  ensureTravelEmbassiesTable();

  try {
    const visa = db.prepare(`
      SELECT v.*, 
             c.name as customer_name, c.phone as customer_phone, c.nationality as customer_nationality, c.country as customer_country,
             p.name_ar as passenger_name_ar, p.name_en as passenger_name_en, p.phone as passenger_phone, p.passport_number, p.nationality as passenger_nationality,
             CASE WHEN v.supplier_office_id IS NOT NULL AND (v.supplier_source_type IS NULL OR v.supplier_source_type = 'partner_office') THEN po.name ELSE NULL END as supplier_office_official_name,
             CASE WHEN v.supplier_office_id IS NOT NULL AND (v.supplier_source_type IS NULL OR v.supplier_source_type = 'partner_office') THEN po.phone ELSE NULL END as supplier_office_phone,
             CASE WHEN v.supplier_office_id IS NOT NULL AND (v.supplier_source_type IS NULL OR v.supplier_source_type = 'partner_office') THEN po.whatsapp_number ELSE NULL END as supplier_office_whatsapp,
             emb.name as embassy_name, emb.country as embassy_country, emb.whatsapp_number as embassy_whatsapp, emb.phone as embassy_phone
      FROM travel_visas v
      LEFT JOIN customers c ON c.id = v.customer_id
      LEFT JOIN travel_passengers p ON p.id = v.passenger_id
      LEFT JOIN travel_partner_offices po ON po.id = v.supplier_office_id AND (v.supplier_source_type IS NULL OR v.supplier_source_type = 'partner_office')
      LEFT JOIN travel_embassies emb ON emb.id = v.embassy_id
      WHERE v.id = ?
    `).get(req.params.id) as any;

    if (!visa) {
      res.status(404).json({ error: "لم يتم العثور على معاملة التأشيرة المطلوبة" });
      return;
    }

    const {
      recipient_type = "customer", // 'customer', 'passenger', 'embassy', 'office', 'custom'
      custom_phone,
      custom_message,
      template_type = "status_update",
      language = "auto"
    } = req.body;

    let targetPhone = custom_phone || "";
    let targetName = "";

    if (recipient_type === "embassy") {
      targetPhone = targetPhone || visa.embassy_whatsapp || visa.embassy_phone || "";
      targetName = visa.embassy_name || "السفارة / القنصلية الموقرة";
    } else if (recipient_type === "office") {
      targetPhone = targetPhone || visa.supplier_office_whatsapp || visa.supplier_office_phone || "";
      targetName = visa.supplier_office_official_name || visa.supplier_office_name || "المكتب المعتمد";
    } else if (recipient_type === "passenger") {
      targetPhone = targetPhone || visa.passenger_phone || visa.customer_phone || "";
      targetName = visa.passenger_name_ar || visa.passenger_name_en || visa.customer_name || "المسافر الكريم";
    } else {
      // Default to customer
      targetPhone = targetPhone || visa.customer_phone || visa.passenger_phone || "";
      targetName = visa.customer_name || visa.passenger_name_ar || "العميل الكريم";
    }

    if (!targetPhone) {
      res.status(400).json({ error: `لا يوجد رقم هاتف أو واتساب مسجل لـ (${targetName}). يرجى إدخال الرقم يدوياً.` });
      return;
    }

    const cleanPhone = String(targetPhone).replace(/[^\d+]/g, "").replace(/^00/, "+");

    // Determine recipient language dynamically by nationality / embassy country / office destination
    const explicitLang = language && language !== "auto" ? normalizeVisaLang(language) : null;
    let detectedLang: VisaLangCode = "ar";
    if (explicitLang) {
      detectedLang = explicitLang;
    } else if (recipient_type === "embassy") {
      detectedLang = detectLanguageFromCountry(visa.embassy_country || visa.country);
    } else if (recipient_type === "office") {
      detectedLang = detectLanguageFromCountry(visa.country);
    } else if (recipient_type === "passenger") {
      detectedLang = detectLanguageFromNationality(visa.passenger_nationality || visa.customer_nationality || visa.customer_country);
    } else {
      detectedLang = detectLanguageFromNationality(visa.customer_nationality || visa.passenger_nationality || visa.customer_country);
    }

    const agency = getSystemAgencyProfile();
    const paxName = visa.passenger_name_ar || visa.passenger_name_en || visa.customer_name || "المسافر";
    const vType = visa.visa_type || "التأشيرة";
    const vCountry = visa.country || "السعودية";
    const vNo = visa.issued_visa_number || visa.visa_number || "";

    let textBody = custom_message || "";
    if (!textBody) {
      textBody = buildLocalizedVisaWhatsAppMessage({
        lang: detectedLang,
        recipientType: recipient_type as any,
        templateType: template_type,
        recipientName: targetName,
        passengerName: paxName,
        customerName: visa.customer_name || targetName,
        country: vCountry,
        visaType: vType,
        passportNo: visa.passport_number || "---",
        applicationNo: visa.service_voucher_no || visa.application_number || visa.visa_number || `VSA-${visa.id}`,
        issuedVisaNo: vNo,
        status: visa.status || "under_process",
        rejectionReason: visa.rejection_reason || undefined,
        embassyName: visa.embassy_name || undefined,
        officeName: targetName,
        agencyName: agency.businessName || "وكالة أومني فلاي للسفريات والسياحة",
      });
    }

    // Try automatic 4WhatsApp Gateway dispatch
    let dispatched = false;
    let gatewayName = "4WhatsApp Gateway";
    try {
      const gwRes = await dispatchViaActiveGateways(cleanPhone, textBody);
      dispatched = Boolean(gwRes?.dispatched);
      if (gwRes?.gateway) gatewayName = gwRes.gateway;
    } catch (e: any) {
      console.warn("Direct 4WhatsApp dispatch notice:", e.message);
    }

    // Save to travel_notification_logs
    try {
      db.prepare(`
        INSERT INTO travel_notification_logs (
          recipient_name, recipient_phone, message_type, message_body, status, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `).run(
        targetName, cleanPhone, `visa_${recipient_type}_${template_type}_${detectedLang}`, textBody,
        dispatched ? 'sent' : 'logged', dispatched ? null : 'تم التجهيز للإرسال'
      );
    } catch {}

    // Mirror into In-App WhatsApp Chat workspace
    try {
      const chatContactType =
        recipient_type === "embassy"
          ? "embassy"
          : recipient_type === "office"
          ? "supplier"
          : recipient_type === "passenger"
          ? "passenger"
          : recipient_type === "customer"
          ? "customer"
          : undefined;
      recordWhatsAppChatMessage({
        phone: cleanPhone,
        contactName: targetName,
        contactType: chatContactType,
        contactRefId:
          recipient_type === "embassy"
            ? (visa.embassy_id ? Number(visa.embassy_id) : null)
            : recipient_type === "office"
            ? (visa.supplier_office_id ? Number(visa.supplier_office_id) : null)
            : recipient_type === "passenger"
            ? (visa.passenger_id ? Number(visa.passenger_id) : null)
            : (visa.customer_id ? Number(visa.customer_id) : null),
        direction: "outbound",
        messageType: "text",
        body: textBody,
        status: dispatched ? "delivered" : "sent",
        gateway: gatewayName,
        isRead: true,
        entityType: "visa",
        entityId: Number(req.params.id),
        sentBy: user.name || user.username,
      });
    } catch {}

    const pureDigits = cleanPhone.replace(/\D/g, "");
    const waLink = `https://api.whatsapp.com/send?phone=${pureDigits}&text=${encodeURIComponent(textBody)}`;

    res.json({
      success: true,
      dispatched,
      gateway: gatewayName,
      detected_language: detectedLang,
      recipient_name: targetName,
      recipient_phone: cleanPhone,
      message_text: textBody,
      wa_link: waLink
    });
  } catch (err: any) {
    console.error("Error in visa WhatsApp dispatch:", err);
    res.status(500).json({ error: err.message || "حدث خطأ أثناء محاولة إرسال رسالة الواتساب" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// ACCOUNTING REVERSAL (عكس وتصحيح القيد المحاسبي لمعاملة التأشيرة)
// ─────────────────────────────────────────────────────────────────────────────
router.post("/travel/visas/:id/reverse-entry", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_services_visas_buses", "ليس لديك صلاحية تنفيذ عمليات التأشيرات")) return;
  if (!requireGranularPermission(user, res, "perm_edit_entries", "ليس لديك صلاحية عكس أو تعديل القيود المحاسبية")) return;

  try {
    const visa = db.prepare("SELECT * FROM travel_visas WHERE id = ?").get(req.params.id) as any;
    if (!visa) {
      res.status(404).json({ error: "لم يتم العثور على معاملة التأشيرة" });
      return;
    }

    if (visa.is_reversed === 1) {
      res.status(400).json({ error: "تم عكس القيد المحاسبي لهذه المعاملة مسبقاً ولا يمكن تكرار العكس." });
      return;
    }

    const { reason = "عكس وتصحيح القيد بطلب من الإدارة المالية" } = req.body;

    // Find original journal entry
    const origEntry = db.prepare("SELECT * FROM journal_entries WHERE source_type = 'travel_visas' AND source_id = ?").get(visa.id) as any;
    if (!origEntry) {
      res.status(400).json({ error: "لا يوجد قيد محاسبي مسجل لهذه المعاملة ليتم عكسه." });
      return;
    }

    const origLines = db.prepare("SELECT * FROM journal_entry_lines WHERE journal_entry_id = ?").all(origEntry.id) as any[];
    if (!origLines || origLines.length === 0) {
      res.status(400).json({ error: "أسطر القيد المحاسبي الأصلي غير موجودة." });
      return;
    }

    // Create opposing lines (reversal: switch debit <-> credit)
    const reversedLines = origLines.map(l => ({
      account_code: l.account_code,
      debit: Number(l.credit || 0),
      credit: Number(l.debit || 0),
      description: `[عكس قيد #${origEntry.entry_number || origEntry.id}] ${reason} - معاملة ${visa.service_voucher_no || visa.application_number}`,
      currency: l.currency || visa.customer_currency || "SAR"
    }));

    const revDate = getBusinessDate("travel");
    const revDesc = `عكس قيد تسوية معاملة تأشيرة رقم ${visa.service_voucher_no || visa.application_number} (${reason})`;

    const reversalId = createDoubleEntryJournal(
      revDate, revDesc, "travel_visas_reversal", visa.id, reversedLines,
      { reference_no: `REV-${visa.service_voucher_no || visa.id}`, doc_type: "travel_visas_reversal", currency: visa.customer_currency || "SAR" }
    );

    // Update visa to mark reversal
    db.prepare(`
      UPDATE travel_visas SET
        is_reversed = 1,
        reversal_entry_id = ?,
        notes = COALESCE(notes, '') || ' | تم عكس القيد المحاسبي بتاريخ ' || date('now', 'localtime')
      WHERE id = ?
    `).run(reversalId, visa.id);

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: "عكس قيد محاسبي لتأشيرة",
      actionType: "update",
      entityType: "travel_visas",
      entityId: Number(visa.id),
      details: `عكس القيد المحاسبي لمعاملة التأشيرة #${visa.id} بموجب قيد عكسي #${reversalId}`
    });

    res.json({
      success: true,
      message: "تم عكس القيد المحاسبي بنجاح وإنشاء القيد التصحيحي المقابل بدقة تامة.",
      reversal_journal_entry_id: reversalId
    });
  } catch (err: any) {
    console.error("Error reversing journal entry:", err);
    res.status(500).json({ error: err.message || "حدث خطأ أثناء عكس القيد المحاسبي" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GDS AIRLINE LINKAGE (ربط التأشيرة برحلة طيران وتذكرة GDS)
// ─────────────────────────────────────────────────────────────────────────────
router.post("/travel/visas/:id/link-gds-flight", (req, res) => {
  const user = getAuthUser(req);
  if (!user) { res.status(401).json({ error: "غير مصرح" }); return; }

  const { pnr, airline_code, flight_number, ticket_number, route } = req.body;
  const noteAddition = ` | تذكرة GDS مرتبطة: PNR=${pnr || 'N/A'}, خط=${airline_code || ''} ${flight_number || ''}, مسار=${route || ''}, تذكرة=${ticket_number || ''}`;

  db.prepare(`
    UPDATE travel_visas SET
      checklist_ticket = 1,
      notes = COALESCE(notes, '') || ?
    WHERE id = ?
  `).run(noteAddition, req.params.id);

  const updated = db.prepare("SELECT * FROM travel_visas WHERE id = ?").get(req.params.id);
  res.json({ success: true, message: "تم ربط بيانات رحلة وتذكرة GDS بالمعاملة بنجاح", visa: updated });
});

export default router;
