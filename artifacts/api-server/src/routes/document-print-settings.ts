import { Router } from "express";
import { db, logAudit } from "../lib/sqlite";
import { getAuthUser } from "./auth";
import { isSuperAdminUser, isBranchManagerUser, normalizeRole } from "../lib/branch-access";

const router = Router();

try {
  db.prepare("ALTER TABLE document_print_settings ADD COLUMN header_right_text_1 TEXT DEFAULT 'وكالة أومني فلاي برو للسياحة والسفر'").run();
  db.prepare("ALTER TABLE document_print_settings ADD COLUMN header_right_text_2 TEXT DEFAULT 'المركز الرئيسي - خدمات الطيران والتأشيرات'").run();
  db.prepare("ALTER TABLE document_print_settings ADD COLUMN header_right_text_3 TEXT DEFAULT 'خدمة العملاء الموحدة'").run();
  db.prepare("ALTER TABLE document_print_settings ADD COLUMN header_left_text_1 TEXT DEFAULT 'Omnifly Pro Travel & Tourism'").run();
  db.prepare("ALTER TABLE document_print_settings ADD COLUMN header_left_text_2 TEXT DEFAULT 'Ticketing & Visa Services'").run();
  db.prepare("ALTER TABLE document_print_settings ADD COLUMN header_left_text_3 TEXT DEFAULT 'Support & Customer Care'").run();
  db.prepare("ALTER TABLE document_print_settings ADD COLUMN currency TEXT DEFAULT 'SAR'").run();
} catch (e) {
  // Ignore if columns already exist
}

router.get("/document-print-settings", (_req, res) => {
  let row = db.prepare("SELECT * FROM document_print_settings WHERE id = 1").get() as any;
  if (!row) {
    db.prepare(`
      INSERT OR IGNORE INTO document_print_settings (
        id, company_name, company_subtitle, logo_url,
        customer_header_text, customer_footer_text,
        employee_header_text, employee_footer_text,
        voucher_receipt_title, voucher_payment_title, voucher_footer_text,
        report_header_text, report_footer_text, accent_color,
        header_right_text_1, header_right_text_2, header_right_text_3,
        header_left_text_1, header_left_text_2, header_left_text_3
      ) VALUES (1, 'Omnifly Pro', 'وكالة أومني فلاي برو للسياحة والسفر', '/omnisystem-logo.png', 'كشف حساب عميل معتمد', 'شكراً لتعاملكم معنا - يُرجى مراجعة الحسابات خلال 15 يوماً', 'كشف حساب ومسير رواتب موظف', 'إدارة الموارد البشرية - التوقيع والاعتماد', 'سند قبض', 'سند صرف', 'المحاسب _______ المدير _______ المستلم _______', 'تقرير عام شامل', 'طبع بواسطة نظام Omnifly Pro', '#2563eb', 'وكالة أومني فلاي برو للسياحة والسفر', 'المركز الرئيسي - خدمات الطيران والتأشيرات', 'خدمة العملاء الموحدة', 'Omnifly Pro Travel & Tourism', 'Ticketing & Visa Services', 'Support & Customer Care')
    `).run();
    row = db.prepare("SELECT * FROM document_print_settings WHERE id = 1").get();
  }

  const sysRows = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const sysMap: Record<string, string> = {};
  for (const r of sysRows) {
    sysMap[r.key] = r.value;
  }
  let travelSys: any = null;
  try {
    travelSys = db.prepare("SELECT * FROM travel_system_settings WHERE id = 1").get();
  } catch {}

  const sysCurrency = sysMap["currency"] || "SAR";
  const resolvedCompanyName =
    (sysMap["businessName"] && sysMap["businessName"] !== "null" ? sysMap["businessName"] : null) ||
    row.company_name ||
    travelSys?.company_name_ar ||
    "OmniFly Pro";
  const resolvedLogoUrl =
    (sysMap["logoUrl"] && sysMap["logoUrl"] !== "null" ? sysMap["logoUrl"] : null) ||
    row.logo_url ||
    travelSys?.logo_url ||
    "/omnisystem-logo.png";
  const resolvedAddress =
    (sysMap["address"] && sysMap["address"] !== "null" ? sysMap["address"] : null) ||
    travelSys?.address ||
    row.header_right_text_2 ||
    "";
  const resolvedPhone =
    (sysMap["phone"] && sysMap["phone"] !== "null" ? sysMap["phone"] : null) ||
    travelSys?.phone_primary ||
    row.header_right_text_3 ||
    "";
  const resolvedTaxNumber =
    (sysMap["taxNumber"] && sysMap["taxNumber"] !== "null" ? sysMap["taxNumber"] : null) ||
    travelSys?.tax_number ||
    "";

  res.json({
    companyName: resolvedCompanyName,
    companyNameEn: travelSys?.company_name_en || row.header_left_text_1 || "",
    companySubtitle: row.company_subtitle || travelSys?.company_activity_ar || "",
    logoUrl: resolvedLogoUrl,
    printLogo: sysMap["printLogo"] ?? "true",
    companyAddress: resolvedAddress,
    companyPhone: resolvedPhone,
    companyMobile: travelSys?.phone_secondary || "",
    companyEmail: travelSys?.email || "",
    companyTaxNumber: resolvedTaxNumber,
    companyCR: travelSys?.license_number || "",
    currency: sysCurrency,
    customerHeaderText: row.customer_header_text,
    customerFooterText: row.customer_footer_text,
    employeeHeaderText: row.employee_header_text,
    employeeFooterText: row.employee_footer_text,
    voucherReceiptTitle: row.voucher_receipt_title,
    voucherPaymentTitle: row.voucher_payment_title,
    voucherFooterText: row.voucher_footer_text,
    reportHeaderText: row.report_header_text,
    reportFooterText: row.report_footer_text,
    accentColor: row.accent_color,
    headerRightText1: resolvedCompanyName || row.header_right_text_1,
    headerRightText2: resolvedAddress || row.header_right_text_2,
    headerRightText3: resolvedPhone || row.header_right_text_3,
    headerLeftText1: row.header_left_text_1,
    headerLeftText2: row.header_left_text_2,
    headerLeftText3: row.header_left_text_3,
  });
});

router.put("/document-print-settings", (req, res) => {
  try {
    const user = getAuthUser(req);
    if (!user || (!isSuperAdminUser(user) && !isBranchManagerUser(user) && normalizeRole(user.role) !== "branch_manager")) {
      res.status(403).json({ error: "غير مصرح لك بتعديل إعدادات النظام" });
      return;
    }

    const {
      companyName,
      companySubtitle,
      logoUrl,
      customerHeaderText,
      customerFooterText,
      employeeHeaderText,
      employeeFooterText,
      voucherReceiptTitle,
      voucherPaymentTitle,
      voucherFooterText,
      reportHeaderText,
      reportFooterText,
      accentColor,
      headerRightText1,
      headerRightText2,
      headerRightText3,
      headerLeftText1,
      headerLeftText2,
      headerLeftText3,
    } = req.body;

    console.log(`Update print settings request from user: ${user.name}`);

    if (logoUrl && logoUrl.startsWith("data:image")) {
      console.log(`New logo upload detected. Length: ${logoUrl.length} chars`);
      if (logoUrl.length > 2 * 1024 * 1024) {
        console.warn("Large logo image detected (> 2MB Base64)");
      }
    }

    const updateStmt = db.prepare(`
      UPDATE document_print_settings SET
        company_name = ?,
        company_subtitle = ?,
        logo_url = ?,
        customer_header_text = ?,
        customer_footer_text = ?,
        employee_header_text = ?,
        employee_footer_text = ?,
        voucher_receipt_title = ?,
        voucher_payment_title = ?,
        voucher_footer_text = ?,
        report_header_text = ?,
        report_footer_text = ?,
        accent_color = ?,
        header_right_text_1 = ?,
        header_right_text_2 = ?,
        header_right_text_3 = ?,
        header_left_text_1 = ?,
        header_left_text_2 = ?,
        header_left_text_3 = ?
      WHERE id = 1
    `);

    updateStmt.run(
      companyName || "OmniSystem Pro",
      companySubtitle || "",
      logoUrl || "/omnisystem-logo.png",
      customerHeaderText || "",
      customerFooterText || "",
      employeeHeaderText || "",
      employeeFooterText || "",
      voucherReceiptTitle || "سند قبض",
      voucherPaymentTitle || "سند صرف",
      voucherFooterText || "",
      reportHeaderText || "",
      reportFooterText || "",
      accentColor || "#2563eb",
      headerRightText1 || "",
      headerRightText2 || "",
      headerRightText3 || "",
      headerLeftText1 || "",
      headerLeftText2 || "",
      headerLeftText3 || ""
    );

    try {
      if (logoUrl) {
        db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('logoUrl', ?)").run(String(logoUrl));
        db.prepare("UPDATE travel_system_settings SET logo_url = ? WHERE id = 1").run(String(logoUrl));
      }
      if (companyName) {
        db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('businessName', ?)").run(String(companyName));
        db.prepare("UPDATE travel_system_settings SET company_name_ar = ? WHERE id = 1").run(String(companyName));
        db.prepare("UPDATE website_settings SET site_title = COALESCE(?, site_title) WHERE id = 1").run(String(companyName));
      }
      if (headerRightText2) {
        db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('address', ?)").run(String(headerRightText2));
        db.prepare("UPDATE travel_system_settings SET address = ? WHERE id = 1").run(String(headerRightText2));
      }
      if (headerRightText3) {
        db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('phone', ?)").run(String(headerRightText3));
        db.prepare("UPDATE travel_system_settings SET phone_primary = ? WHERE id = 1").run(String(headerRightText3));
      }
    } catch (e) {
      console.error("Error syncing print settings to settings table:", e);
    }

    const row = db.prepare("SELECT * FROM document_print_settings WHERE id = 1").get() as any;
    
    logAudit(user.id, user.name, "تعديل إعدادات الطباعة والوثائق", `تم تحديث الهوية البصرية والنصوص بنجاح`);

    res.json({
      companyName: row.company_name,
      companySubtitle: row.company_subtitle,
      logoUrl: row.logo_url,
      customerHeaderText: row.customer_header_text,
      customerFooterText: row.customer_footer_text,
      employeeHeaderText: row.employee_header_text,
      employeeFooterText: row.employee_footer_text,
      voucherReceiptTitle: row.voucher_receipt_title,
      voucherPaymentTitle: row.voucher_payment_title,
      voucherFooterText: row.voucher_footer_text,
      reportHeaderText: row.report_header_text,
      reportFooterText: row.report_footer_text,
      accentColor: row.accent_color,
      headerRightText1: row.header_right_text_1,
      headerRightText2: row.header_right_text_2,
      headerRightText3: row.header_right_text_3,
      headerLeftText1: row.header_left_text_1,
      headerLeftText2: row.header_left_text_2,
      headerLeftText3: row.header_left_text_3,
    });
  } catch (error: any) {
    console.error("Critical error in document-print-settings PUT:", error);
    res.status(500).json({ 
      error: "حدث خطأ في الخادم أثناء حفظ الإعدادات", 
      details: error.message 
    });
  }
});

export default router;
