import { Router } from "express";
import { db } from "../lib/sqlite";
import { getAuthUser } from "./auth";
import {
  getBusinessDayConfig,
  getBusinessDayStatus,
  invalidateBusinessDayConfigCache,
} from "../lib/business-day";
import {
  normalizeCurrencyName,
  getConversionMultiplier,
  convertCurrency,
  getSystemPrimaryCurrency,
} from "../lib/currency-converter";
import { scheduleAutoSync } from "./travel-portals";
import { hasGranularPermission, isSuperAdminUser, requireGranularPermission } from "../lib/branch-access";

const router = Router();

function getSettingsObj() {
  const rows = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const map: Record<string, any> = {};
  for (const r of rows) {
    if (r.value === "true") map[r.key] = true;
    else if (r.value === "false") map[r.key] = false;
    else if (r.value === "null" || r.value === "") map[r.key] = null;
    else if (!isNaN(Number(r.value)) && r.value !== "") map[r.key] = Number(r.value);
    else map[r.key] = r.value;
  }
  let docRow = null;
  try {
    docRow = db.prepare("SELECT company_name, logo_url FROM document_print_settings WHERE id = 1").get() as any;
  } catch {}

  const logoUrlVal = map["logoUrl"] && map["logoUrl"] !== "null" ? map["logoUrl"] : docRow?.logo_url ?? null;
  const businessNameVal = map["businessName"] && map["businessName"] !== "مطعمي" ? map["businessName"] : docRow?.company_name || map["businessName"] || "وكالة السفريات والسياحة ERP";

  return {
    businessName: businessNameVal,
    address: map["address"] ?? null,
    phone: map["phone"] ?? null,
    taxNumber: map["taxNumber"] ?? null,
    taxRate: map["taxRate"] ?? 15,
    currency: map["currency"] ?? "ريال",
    receiptMessage: map["receiptMessage"] ?? null,
    printLogo: map["printLogo"] ?? true,
    printQr: map["printQr"] ?? false,
    showCashier: map["showCashier"] ?? true,
    showCustomer: map["showCustomer"] ?? true,
    allowCashierDiscount: map["allowCashierDiscount"] ?? false,
    // Receipt format
    receiptPaperSize: map["receiptPaperSize"] ?? "80mm",
    showOrderNumber: map["showOrderNumber"] ?? true,
    showTableNumber: map["showTableNumber"] ?? true,
    showDateTime: map["showDateTime"] ?? true,
    showBarcode: map["showBarcode"] ?? false,
    showOrderType: map["showOrderType"] ?? true,
    showTax: map["showTax"] ?? true,
    showDiscount: map["showDiscount"] ?? true,
    showNotes: map["showNotes"] ?? true,
    // Print behavior
    autoPrintTrigger: map["autoPrintTrigger"] ?? "print_button",
    maxReprintCount: map["maxReprintCount"] ?? 3,
    masterCopiesCount: map["masterCopiesCount"] ?? 2,
    logoUrl: logoUrlVal,
    systemLogoUrl: map["systemLogoUrl"] ?? null,

    // Business Day Rollover & Cutoff Time Settings
    businessDayCutoffEnabled: map["businessDayCutoffEnabled"] !== false,
    businessDayCutoffTime: map["businessDayCutoffTime"] ?? "03:00",
    businessDayRolloverHour: map["businessDayRolloverHour"] !== undefined ? Number(map["businessDayRolloverHour"]) : 3,
    applyCutoffToAccounting: map["applyCutoffToAccounting"] !== false,
    applyCutoffToTravel: map["applyCutoffToTravel"] !== false,
    applyCutoffToTravelServices: map["applyCutoffToTravelServices"] !== false,
    applyCutoffToSales: map["applyCutoffToSales"] !== false,
    applyCutoffToPurchases: map["applyCutoffToPurchases"] !== false,
    applyCutoffToHR: map["applyCutoffToHR"] !== false,
  };
}

function getPublicSettingsSubset(full: ReturnType<typeof getSettingsObj>) {
  return {
    businessName: full.businessName,
    address: full.address,
    phone: full.phone,
    taxRate: full.taxRate,
    currency: full.currency,
    printLogo: full.printLogo,
    logoUrl: full.logoUrl,
    systemLogoUrl: full.systemLogoUrl,
  };
}

router.get("/settings", (req, res) => {
  const full = getSettingsObj();
  const user = getAuthUser(req);
  if (!user) {
    res.json(getPublicSettingsSubset(full));
    return;
  }
  res.json(full);
});

router.get("/settings/business-day", (_req, res) => {
  res.json(getBusinessDayStatus());
});

router.put("/settings", (req, res) => {
  try {
    const user = getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: "يرجى تسجيل الدخول لتعديل إعدادات النظام" });
      return;
    }
    const hasAdminModule = Array.isArray(user?.allowed_modules) && user.allowed_modules.includes("sys_admin");
    const isPermittedRole = Boolean(
      isSuperAdminUser(user) || user.role === "admin" || user.role === "developer" || user.role === "accountant" || user.role === "manager" || hasAdminModule
    );
    if (!isPermittedRole || !hasGranularPermission(user, "perm_admin_settings")) {
      res.status(403).json({ error: "ليس لديك صلاحية تعديل إعدادات النظام" });
      return;
    }
    const upsert = db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)");
    let updates = req.body as Record<string, any>;
    if (updates && updates.data && typeof updates.data === "object") {
      updates = updates.data;
    }
    if (updates && typeof updates === "object") {
      // 1. Capture the true current system currency BEFORE any database writes
      const oldCurrRow = db.prepare("SELECT value FROM settings WHERE key = 'currency'").get() as { value: string } | undefined;
      const oldCurrency = oldCurrRow?.value || "YER";
      const newCurrency = updates.currency ? String(updates.currency) : undefined;
      const customRate = updates.conversionRate ? Number(updates.conversionRate) : undefined;

      // 2. Perform safe and vault balance conversions only if safes/cash drawers have actual non-zero balance
      const currencyChanged = newCurrency && normalizeCurrencyName(newCurrency) !== normalizeCurrencyName(oldCurrency);
      if (newCurrency && (currencyChanged || updates.forceConvertCurrency === true)) {
        try {
          const safes = db.prepare("SELECT id, name, balance, opening_balance, actual_balance, currency, base_balance, base_currency FROM safes").all() as any[];
          const totalSafeBalance = safes.reduce((sum, s) => sum + Math.abs(Number(s.balance || s.actual_balance || 0)), 0);

          if (totalSafeBalance > 0) {
            for (const s of safes) {
              const baseBal = s.base_balance !== null && s.base_balance !== undefined ? Number(s.base_balance) : 0;
              const baseCurr = s.base_currency || "YER";
              
              let newBalance = 0;
              let newOpening = 0;
              let newActual = 0;

              if (normalizeCurrencyName(newCurrency) === normalizeCurrencyName(baseCurr)) {
                newBalance = baseBal;
                newOpening = s.opening_balance ? Math.round(Number(s.opening_balance)) : 0;
                newActual = baseBal;
              } else {
                const mult = getConversionMultiplier(baseCurr, newCurrency, customRate);
                newBalance = Math.round(baseBal * mult * 100) / 100;
                newOpening = Math.round((s.opening_balance || 0) * mult * 100) / 100;
                newActual = Math.round((s.actual_balance || 0) * mult * 100) / 100;
              }

              db.prepare(`
                UPDATE safes 
                SET balance = ?, opening_balance = ?, actual_balance = ?, currency = ?, base_balance = ?, base_currency = ?
                WHERE id = ?
              `).run(newBalance, newOpening, newActual, newCurrency, baseBal, baseCurr, s.id);
            }
          } else {
            // Zero balance in safes: do not convert balances, just update currency tag if needed
            for (const s of safes) {
              db.prepare(`UPDATE safes SET currency = ? WHERE id = ?`).run(newCurrency, s.id);
            }
          }

          // Also update default_currency in travel_system_settings
          try {
            db.prepare("UPDATE travel_system_settings SET default_currency = ?").run(newCurrency);
          } catch {}

          // Write audit log
          try {
            db.prepare(`
              INSERT INTO audit_logs (user_id, user_name, action, details, created_at)
              VALUES (?, ?, ?, ?, datetime('now'))
            `).run(
              user.id,
              user.name || user.username || "admin",
              "مصارفة وتحويل عملة النظام",
              `تم تغيير عملة النظام من (${oldCurrency}) إلى (${newCurrency}) وتمت مصارفة وتحويل جميع أرصدة الصناديق والخزائن بنجاح وبثبات تام.`
            );
          } catch {}
        } catch (currErr: any) {
          console.error("Error converting safe balances:", currErr);
        }
      }

      // 3. Upsert settings values
      for (const [k, v] of Object.entries(updates)) {
        if (k === "systemLogoUrl" && user.role !== "developer") {
          continue;
        }
        if (k === "forceConvertCurrency" || k === "conversionRate") {
          continue;
        }
        const strVal = v === null || v === undefined ? "null" : typeof v === "object" ? JSON.stringify(v) : String(v);
        upsert.run(k, strVal);

        // Sync with document_print_settings, website_settings, and travel_system_settings tables
        if (k === "logoUrl") {
          const logoVal = v && v !== "null" ? String(v) : "";
          try {
            db.prepare("UPDATE document_print_settings SET logo_url = ? WHERE id = 1").run(logoVal || "/omnisystem-logo.png");
          } catch {}
          if (logoVal) {
            try {
              db.prepare("UPDATE website_settings SET logo_url = COALESCE(?, logo_url) WHERE id = 1").run(logoVal);
            } catch {}
            try {
              db.prepare("UPDATE travel_system_settings SET logo_url = ? WHERE id = 1").run(logoVal);
            } catch {}
          }
        }
        if (k === "businessName" && v && v !== "null") {
          try {
            db.prepare("UPDATE document_print_settings SET company_name = ?, header_right_text_1 = ? WHERE id = 1").run(String(v), String(v));
          } catch {}
          try {
            db.prepare("UPDATE website_settings SET site_title = COALESCE(?, site_title) WHERE id = 1").run(String(v));
          } catch {}
          try {
            db.prepare("UPDATE travel_system_settings SET company_name_ar = ? WHERE id = 1").run(String(v));
          } catch {}
        }
        if (k === "address" && v !== undefined) {
          const addrVal = v === null || v === "null" ? "" : String(v);
          try {
            db.prepare("UPDATE document_print_settings SET header_right_text_2 = ? WHERE id = 1").run(addrVal);
          } catch {}
          try {
            db.prepare("UPDATE travel_system_settings SET address = ? WHERE id = 1").run(addrVal);
          } catch {}
        }
        if (k === "phone" && v !== undefined) {
          const phoneVal = v === null || v === "null" ? "" : String(v).trim();
          try {
            db.prepare("UPDATE website_settings SET phone = ? WHERE id = 1").run(phoneVal);
          } catch {}
          try {
            db.prepare("UPDATE document_print_settings SET header_right_text_3 = ? WHERE id = 1").run(phoneVal);
          } catch {}
          try {
            db.prepare("UPDATE travel_system_settings SET phone_primary = ? WHERE id = 1").run(phoneVal);
          } catch {}
          if (phoneVal) {
            const digits = phoneVal.replace(/\D/g, "");
            if (digits.length >= 6) {
              try {
                db.prepare(
                  "UPDATE travel_whatsapp_automation_config SET agency_sender = ? WHERE id = 1 AND (agency_sender IS NULL OR agency_sender = '' OR agency_sender = '966500000000')"
                ).run(digits);
              } catch {}
            }
          }
        }
        if (k === "taxNumber" && v !== undefined) {
          const taxVal = v === null || v === "null" ? "" : String(v);
          try {
            db.prepare("UPDATE travel_system_settings SET tax_number = ? WHERE id = 1").run(taxVal);
          } catch {}
        }
        if (k === "email" && v && v !== "null") {
          try {
            db.prepare("UPDATE website_settings SET email = COALESCE(?, email) WHERE id = 1").run(String(v));
          } catch {}
          try {
            db.prepare("UPDATE travel_system_settings SET email = ? WHERE id = 1").run(String(v));
          } catch {}
        }
        if (k === "currency" && v && v !== "null") {
          try {
            db.prepare("UPDATE website_settings SET currency = COALESCE(?, currency) WHERE id = 1").run(String(v));
          } catch {}
          try {
            db.prepare("UPDATE travel_system_settings SET default_currency = ? WHERE id = 1").run(String(v));
          } catch {}
          try {
            db.prepare("ALTER TABLE document_print_settings ADD COLUMN currency TEXT DEFAULT 'SAR'").run();
          } catch {}
          try {
            db.prepare("UPDATE document_print_settings SET currency = ? WHERE id = 1").run(String(v));
          } catch {}
        }
      }
      invalidateBusinessDayConfigCache();

      // Trigger instantaneous automatic cloud sync to Netlify & Portal
      try {
        scheduleAutoSync(user.id, user.name || user.username);
      } catch (syncErr) {
        console.warn("Auto-sync trigger warning from settings:", syncErr);
      }
    }
    res.json(getSettingsObj());
  } catch (err: any) {
    console.error("Error updating settings:", err);
    res.status(500).json({ error: "حدث خطأ أثناء حفظ الإعدادات", message: err?.message });
  }
});

// Force convert / synchronize existing balances to current system primary currency
router.post("/settings/convert-balances", (req, res) => {
  try {
    const authUser = getAuthUser(req);
    if (!requireGranularPermission(authUser, res, "perm_admin_settings", "ليس لديك صلاحية تحويل عملات النظام")) return;
    const currentPrimary = getSystemPrimaryCurrency();
    const { fromCurrency = "YER", conversionRate } = req.body || {};
    const customRate = conversionRate ? Number(conversionRate) : undefined;

    const safes = db.prepare("SELECT id, name, balance, opening_balance, actual_balance, currency, base_balance, base_currency FROM safes").all() as any[];
    const totalSafeBalance = safes.reduce((sum, s) => sum + Math.abs(Number(s.balance || s.actual_balance || 0)), 0);

    if (totalSafeBalance <= 0) {
      return res.json({
        success: true,
        message: "لا توجد أرصدة أو مبالغ في الخزائن والصندوق لتحويلها، تم تخطي عملية المصارفة بأمان.",
        primaryCurrency: currentPrimary,
        convertedSafes: []
      });
    }

    const results: any[] = [];

    for (const s of safes) {
      const baseBal = s.base_balance !== null && s.base_balance !== undefined ? Number(s.base_balance) : 0;
      const baseCurr = s.base_currency || "YER";
      
      let newBalance = 0;
      let newOpening = 0;
      let newActual = 0;

      if (normalizeCurrencyName(currentPrimary) === normalizeCurrencyName(baseCurr)) {
        newBalance = baseBal;
        newOpening = s.opening_balance ? Math.round(Number(s.opening_balance)) : 0;
        newActual = baseBal;
      } else {
        const mult = getConversionMultiplier(baseCurr, currentPrimary, customRate);
        newBalance = Math.round(baseBal * mult * 100) / 100;
        newOpening = Math.round((s.opening_balance || 0) * mult * 100) / 100;
        newActual = Math.round((s.actual_balance || 0) * mult * 100) / 100;
      }

      db.prepare(`
        UPDATE safes 
        SET balance = ?, opening_balance = ?, actual_balance = ?, currency = ?, base_balance = ?, base_currency = ?
        WHERE id = ?
      `).run(newBalance, newOpening, newActual, currentPrimary, baseBal, baseCurr, s.id);

      results.push({
        id: s.id,
        name: s.name,
        oldBalance: s.balance,
        newBalance,
        currency: currentPrimary
      });
    }

    try {
      db.prepare("UPDATE travel_system_settings SET default_currency = ?").run(currentPrimary);
    } catch {}

    res.json({ success: true, primaryCurrency: currentPrimary, convertedSafes: results });
  } catch (err: any) {
    res.status(500).json({ error: "فشل تحويل الأرصدة", message: err?.message });
  }
});

export default router;
