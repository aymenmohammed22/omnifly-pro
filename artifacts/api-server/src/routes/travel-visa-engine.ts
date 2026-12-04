import { Router, type Request, type Response } from "express";
import { db, registerTenantSchemaInitializer } from "../lib/sqlite";
import { getAuthUser } from "./auth";
import { syncJournalEntryForSource, buildTravelJournalLines } from "./travel";
import { getCustomerAccountCode, getSupplierAccountCode } from "./customers";
import { getBusinessDate } from "../lib/business-day";

const router = Router();

// ─────────────────────────────────────────────────────────────────────────────
// 1. Schema Initialization
// ─────────────────────────────────────────────────────────────────────────────
export function initVisaEngineSchema(): void {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS travel_visa_engine_countries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        name_ar TEXT NOT NULL,
        name_en TEXT NOT NULL,
        region TEXT NOT NULL DEFAULT 'other',
        flag_emoji TEXT DEFAULT '🌐',
        has_evisa INTEGER DEFAULT 0,
        has_embassy INTEGER DEFAULT 1,
        default_currency TEXT DEFAULT 'USD',
        active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_visa_engine_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        name_ar TEXT NOT NULL,
        name_en TEXT NOT NULL,
        description TEXT,
        icon TEXT DEFAULT 'passport'
      );

      CREATE TABLE IF NOT EXISTS travel_visa_engine_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        country_code TEXT NOT NULL,
        country_name_ar TEXT NOT NULL,
        visa_type TEXT NOT NULL,
        visa_category_code TEXT DEFAULT 'tourism',
        nationality_code TEXT NOT NULL DEFAULT 'ALL',
        nationality_name_ar TEXT NOT NULL DEFAULT 'كافة الجنسيات',
        residence_country TEXT DEFAULT 'ANY',
        purpose TEXT DEFAULT 'all',
        min_age INTEGER DEFAULT 0,
        max_age INTEGER DEFAULT 120,
        requires_visa INTEGER NOT NULL DEFAULT 1, -- 1: مطلوبة مسبقاً, 0: معفي, 2: عند الوصول, 3: إلكترونية eVisa/ETA
        visa_status_text TEXT NOT NULL DEFAULT 'تأشيرة مطلوبة مسبقاً',
        stay_duration_days INTEGER DEFAULT 30,
        validity_duration_days INTEGER DEFAULT 90,
        entry_type TEXT DEFAULT 'سفرة واحدة', -- 'سفرة واحدة', 'متعددة'
        processing_time_min_days INTEGER DEFAULT 5,
        processing_time_max_days INTEGER DEFAULT 15,
        processing_time_notes TEXT,
        biometrics_required INTEGER DEFAULT 1,
        interview_required INTEGER DEFAULT 0,
        evisa_available INTEGER DEFAULT 0,
        evisa_portal_url TEXT,
        application_center TEXT DEFAULT 'السفارة أو المركز المعتمد',
        center_website_url TEXT,
        embassy_official_fee REAL DEFAULT 0,
        center_fee REAL DEFAULT 0,
        agency_service_fee REAL DEFAULT 50,
        insurance_fee REAL DEFAULT 0,
        fee_currency TEXT DEFAULT 'USD',
        source_name TEXT DEFAULT 'الموقع الرسمي للجهة الحكومية',
        source_url TEXT,
        verified_at TEXT DEFAULT (datetime('now', 'localtime')),
        verified_by TEXT DEFAULT 'فريق التدقيق القنصلي',
        guidance_notes TEXT,
        active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_visa_engine_rule_documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rule_id INTEGER NOT NULL REFERENCES travel_visa_engine_rules(id) ON DELETE CASCADE,
        document_name_ar TEXT NOT NULL,
        document_name_en TEXT,
        is_mandatory INTEGER NOT NULL DEFAULT 1, -- 1: إلزامي, 0: اختياري, 2: بديل / مشروط
        condition_note TEXT,
        validity_requirement TEXT,
        sample_hint TEXT,
        sort_order INTEGER DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS travel_visa_engine_rule_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rule_id INTEGER NOT NULL,
        version_number INTEGER NOT NULL DEFAULT 1,
        change_summary TEXT,
        snapshot_json TEXT,
        updated_by TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_visa_engine_application_centers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        name_ar TEXT NOT NULL,
        name_en TEXT NOT NULL,
        countries_served TEXT,
        website_url TEXT,
        booking_url TEXT,
        service_fee_notes TEXT,
        active INTEGER DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS travel_visa_engine_workflows (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        flow_type TEXT NOT NULL, -- 'embassy_sticker' | 'evisa' | 'visa_on_arrival' | 'visa_free'
        step_order INTEGER NOT NULL DEFAULT 1,
        step_title_ar TEXT NOT NULL,
        step_desc_ar TEXT,
        estimated_hours INTEGER DEFAULT 24
      );

      CREATE TABLE IF NOT EXISTS travel_visa_engine_appointments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        visa_id INTEGER,
        passenger_id INTEGER,
        passenger_name TEXT,
        country_code TEXT,
        country_name_ar TEXT,
        center_name TEXT NOT NULL,
        appointment_date TEXT NOT NULL,
        appointment_time TEXT DEFAULT '09:00',
        reference_number TEXT,
        appointment_type TEXT DEFAULT 'biometrics', -- 'biometrics' | 'interview' | 'submission' | 'pickup'
        status TEXT DEFAULT 'scheduled', -- 'scheduled' | 'completed' | 'rescheduled' | 'cancelled'
        notes TEXT,
        created_by TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS travel_visa_engine_status_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        visa_id INTEGER NOT NULL,
        old_status TEXT,
        new_status TEXT NOT NULL,
        note TEXT,
        changed_by TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE INDEX IF NOT EXISTS idx_visa_rules_search ON travel_visa_engine_rules(country_code, visa_type, nationality_code);
      CREATE INDEX IF NOT EXISTS idx_visa_docs_rule ON travel_visa_engine_rule_documents(rule_id);
      CREATE INDEX IF NOT EXISTS idx_visa_versions_rule ON travel_visa_engine_rule_versions(rule_id);
      CREATE INDEX IF NOT EXISTS idx_visa_appts_date ON travel_visa_engine_appointments(appointment_date, status);
      CREATE INDEX IF NOT EXISTS idx_visa_history_visa ON travel_visa_engine_status_history(visa_id);
    `);

    // Clean up legacy typo table if it exists and is empty
    try {
      const legacyExists = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='travel_visa_engine_documents'")
        .get();
      if (legacyExists) {
        const legacyCount = (db.prepare("SELECT COUNT(*) as c FROM travel_visa_engine_documents").get() as any)?.c || 0;
        if (legacyCount === 0) {
          db.exec("DROP TABLE IF EXISTS travel_visa_engine_documents");
        }
      }
    } catch {}

    seedDefaultVisaEngineDataIfEmpty();
  } catch (err) {
    console.warn("initVisaEngineSchema warning:", err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Seeding Comprehensive Realistic Country & Visa Rules (Idempotent)
// ─────────────────────────────────────────────────────────────────────────────
function seedDefaultVisaEngineDataIfEmpty(): void {
  try {
    const insertCountry = db.prepare(`
      INSERT OR IGNORE INTO travel_visa_engine_countries (code, name_ar, name_en, region, flag_emoji, has_evisa, has_embassy, default_currency)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const countries = [
      ["SA", "المملكة العربية السعودية", "Saudi Arabia", "gcc", "🇸🇦", 1, 1, "SAR"],
      ["AE", "الإمارات العربية المتحدة", "United Arab Emirates", "gcc", "🇦🇪", 1, 1, "AED"],
      ["QA", "دولة قطر", "Qatar", "gcc", "🇶🇦", 1, 1, "QAR"],
      ["OM", "سلطنة عُمان", "Oman", "gcc", "🇴🇲", 1, 1, "OMR"],
      ["BH", "مملكة البحرين", "Bahrain", "gcc", "🇧🇭", 1, 1, "BHD"],
      ["KW", "دولة الكويت", "Kuwait", "gcc", "🇰🇼", 1, 1, "KWD"],
      ["EG", "جمهورية مصر العربية", "Egypt", "middle_east", "🇪🇬", 1, 1, "USD"],
      ["JO", "المملكة الأردنية الهاشمية", "Jordan", "middle_east", "🇯🇴", 1, 1, "JOD"],
      ["TR", "الجمهورية التركية", "Turkey", "europe_asia", "🇹🇷", 1, 1, "USD"],
      ["GB", "المملكة المتحدة (بريطانيا)", "United Kingdom", "europe", "🇬🇧", 1, 1, "GBP"],
      ["US", "الولايات المتحدة الأمريكية", "United States", "americas", "🇺🇸", 0, 1, "USD"],
      ["SCH", "دول منطقة الشنغن (فرنسا، ألمانيا، إسبانيا، إيطاليا...)", "Schengen Area", "europe", "🇪🇺", 0, 1, "EUR"],
      ["CA", "كندا", "Canada", "americas", "🇨🇦", 0, 1, "CAD"],
      ["CN", "جمهورية الصين الشعبية", "China", "asia", "🇨🇳", 0, 1, "USD"],
      ["JP", "اليابان", "Japan", "asia", "🇯🇵", 1, 1, "USD"],
      ["MY", "ماليزيا", "Malaysia", "asia", "🇲🇾", 1, 1, "USD"],
      ["AU", "أستراليا", "Australia", "oceania", "🇦🇺", 1, 1, "AUD"],
      ["IN", "الهند", "India", "asia", "🇮🇳", 1, 1, "USD"],
      ["RU", "روسيا الاتحادية", "Russia", "europe_asia", "🇷🇺", 1, 1, "USD"],
      ["ID", "إندونيسيا", "Indonesia", "asia", "🇮🇩", 1, 1, "USD"],
    ];

    const countryCount = (db.prepare("SELECT COUNT(*) as c FROM travel_visa_engine_countries").get() as any)?.c || 0;
    if (countryCount === 0) {
      for (const c of countries) {
        insertCountry.run(...c);
      }
    }

    const insertCat = db.prepare(`
      INSERT OR IGNORE INTO travel_visa_engine_categories (code, name_ar, name_en, description, icon)
      VALUES (?, ?, ?, ?, ?)
    `);

    const categories = [
      ["tourism", "تأشيرة سياحية", "Tourist Visa", "للسياحة وزيارة المعالم الترفيهية والتسوق", "palmtree"],
      ["business", "تأشيرة أعمال وتجارية", "Business Visa", "لحضور اجتماعات المعارض والمؤتمرات وعقد الصفقات", "briefcase"],
      ["family", "زيارة عائلية وشخصية", "Family Visit Visa", "لزيارة الأقارب والأصدقاء المقيمين", "users"],
      ["work", "تأشيرة عمل واستقدام", "Work Visa", "للعمل القانوني لدى كفيل أو جهة عمل معتمدة", "building"],
      ["study", "تأشيرة دراسة وقبول جامعي", "Student Visa", "للدراسة في المعاهد والجامعات المعتمدة", "graduation-cap"],
      ["medical", "تأشيرة علاج واستشفاء", "Medical Visa", "للعلاج في المستشفيات والمراكز التخصصية", "heart-pulse"],
      ["transit", "تأشيرة عبور وترانزيت", "Transit Visa", "للتوقف المؤقت في المطار ومتابعة السفر لدولة ثالثة", "plane"],
      ["umrah_hajj", "تأشيرة عمرة وحج", "Umrah & Hajj Visa", "لأداء مناسك العمرة أو الحج في الأماكن المقدسة", "landmark"],
    ];

    const catCount = (db.prepare("SELECT COUNT(*) as c FROM travel_visa_engine_categories").get() as any)?.c || 0;
    if (catCount === 0) {
      for (const cat of categories) {
        insertCat.run(...cat);
      }
    }

    const rulesCount = (db.prepare("SELECT COUNT(*) as c FROM travel_visa_engine_rules").get() as any)?.c || 0;
    if (rulesCount === 0) {

    const insertRule = db.prepare(`
      INSERT INTO travel_visa_engine_rules (
        country_code, country_name_ar, visa_type, visa_category_code,
        nationality_code, nationality_name_ar, residence_country, purpose,
        requires_visa, visa_status_text, stay_duration_days, validity_duration_days, entry_type,
        processing_time_min_days, processing_time_max_days, processing_time_notes,
        biometrics_required, interview_required, evisa_available, evisa_portal_url,
        application_center, center_website_url,
        embassy_official_fee, center_fee, agency_service_fee, insurance_fee, fee_currency,
        source_name, source_url, verified_at, verified_by, guidance_notes
      ) VALUES (
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, datetime('now', 'localtime'), 'فريق الخبراء القنصلي', ?
      )
    `);

    const insertDoc = db.prepare(`
      INSERT INTO travel_visa_engine_rule_documents (
        rule_id, document_name_ar, document_name_en, is_mandatory, condition_note, validity_requirement, sample_hint, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertVersion = db.prepare(`
      INSERT INTO travel_visa_engine_rule_versions (rule_id, version_number, change_summary, snapshot_json, updated_by)
      VALUES (?, 1, 'تأسيس القاعدة القنصلية الأولية المعتمدة', ?, 'فريق الخبراء القنصلي')
    `);

    const addRuleWithDocs = (
      ruleParams: any[],
      docs: Array<[string, string, number, string, string, string, number]>
    ) => {
      const r = insertRule.run(...ruleParams);
      const ruleId = Number(r.lastInsertRowid);
      for (const d of docs) {
        insertDoc.run(ruleId, ...d);
      }
      insertVersion.run(ruleId, JSON.stringify({ country_code: ruleParams[0], visa_type: ruleParams[2], docs_count: docs.length }));
      return ruleId;
    };

    // 1. UK Standard Visitor (Yemeni / General)
    addRuleWithDocs(
      [
        "GB", "المملكة المتحدة (بريطانيا)", "تأشيرة سياحية عادية (Standard Visitor)", "tourism",
        "YE", "الجنسية اليمنية", "ANY", "tourism",
        1, "تأشيرة لاصقة عبر السفارة ومركز VFS Global (بصمة بيومترية إلزامية)", 180, 180, "متعددة",
        15, 21, "مدة المعالجة القياسية من 3 إلى 6 أسابيع من تاريخ موعد البصمة",
        1, 0, 0, "https://www.gov.uk/standard-visitor",
        "VFS Global", "https://visa.vfsglobal.com",
        150, 45, 100, 35, "USD",
        "UK Visas and Immigration (gov.uk)", "https://www.gov.uk/standard-visitor",
        "يتطلب فحص مالي دقيق لكشف الحساب البنكي لمدة 6 أشهر مع توضيح مصادر الدخل وكافة الإيداعات. يجب تقديم حجوزات طيران وفنادق مبدئية غير مدفوعة."
      ],
      [
        ["أصل جواز السفر وصورة ملونة عنه", "Original Passport", 1, "يجب أن يحتوي على صفحتين فارغتين على الأقل", "ساري المفعول لمدة لا تقل عن 6 أشهر", "صورة عالية الجودة لصفحة البيانات", 1],
        ["كشف حساب بنكي رسمي مختوم لآخر 6 أشهر", "Official Bank Statement 6 Months", 1, "يجب أن يوضح رواتب منتظمة أو حركة تجارية قوية", "صادر خلال آخر 7 أيام قبل موعد التقديم", "يفضل رصيد يغطي تكاليف الرحلة (ما يعادل 3000-5000 دولار كحد أدنى)", 2],
        ["خطاب تعريف بالعمل موجه للسفارة البريطانية", "Employment Letter", 1, "يوضح المسمى الوظيفي، الراتب الشهري، وتاريخ بدء العمل والموافقة على الإجازة", "صادر على مطبوعات الشركة الرسمية ومختوم", "باللغة الإنجليزية أو مترجم ومعتمد", 3],
        ["حجز طيران مبدئي ذهاب وعودة", "Roundtrip Flight Itinerary", 1, "حجز مسار طيران برمز PNR دون الحاجة لشراء التذكرة", "ساري وقت موعد التقديم", "مستخرج من نظام GDS برقم حجز صحيح", 4],
        ["حجز فندقي مؤكد أو خطاب دعوة وسكن", "Hotel Booking / Accommodation Proof", 1, "تغطية كامل فترة الإقامة المذكورة في طلب التأشيرة", "متطابق مع تواريخ الرحلة", "حجز فندق قابل للإلغاء برقم تأكيد رسمي", 5],
        ["السجل التجاري والبطاقة الضريبية", "Commercial Registration & Tax Card", 2, "إلزامي لأصحاب الشركات والمهن الحرة والتجار", "ساري المفعول ومترجم للإنجليزي", "مترجم ترجمة قانونية معتمدة", 6],
        ["وثائق الملكية العقارية أو الاستثمارات", "Property Ownership & Assets Proof", 0, "مستند داعم لإثبات الروابط الوثيقة ببلد الإقامة والعودة", "ساري وموثق", "حجة ملكية عقار أو سيارة أو أسهم", 7]
      ]
    );

    // 2. UK Business Visa (All)
    addRuleWithDocs(
      [
        "GB", "المملكة المتحدة (بريطانيا)", "تأشيرة أعمال ومؤتمرات (Business Visitor)", "business",
        "ALL", "كافة الجنسيات", "ANY", "business",
        1, "تأشيرة أعمال لاصقة عبر مركز VFS Global لحضور الاجتماعات والمعارض", 180, 180, "متعددة",
        15, 21, "من 3 إلى 4 أسابيع من تاريخ أخذ البصمات الحيوية",
        1, 0, 0, "https://www.gov.uk/standard-visitor/visit-on-business",
        "VFS Global", "https://visa.vfsglobal.com",
        150, 45, 110, 35, "USD",
        "UK Visas and Immigration (gov.uk)", "https://www.gov.uk/standard-visitor",
        "يلزم إرفاق دعوة رسمية من الشركة البريطانية الداعية توضح جدول الاجتماعات وتحمل التكاليف أو خطة السفر."
      ],
      [
        ["أصل جواز السفر الساري", "Original Passport", 1, "صفحة فارغة على الأقل", "6 أشهر كحد أدنى", "صورة صفحة البيانات", 1],
        ["خطاب دعوة تجاري رسمي من الجهة البريطانية", "UK Business Invitation Letter", 1, "موضح فيه بيانات الشركة البريطانية والغرض وتواريخ الزيارة", "صادر حديثاً وموقع", "مطبوعات الشركة الداعية", 2],
        ["كشف حساب بنكي لآخر 6 أشهر + السجل التجاري", "Company/Personal Bank Statement & CR", 1, "مختوم ومترجم للإنجليزية", "صادر خلال آخر 10 أيام", "ترجمة قانونية معتمدة", 3],
        ["خطاب تكليف بالمهمة من جهة العمل", "Company Assignment Letter", 1, "يوضح المسمى الوظيفي وتغطية مصاريف السفر", "مختوم ومصدق", "باللغة الإنجليزية", 4]
      ]
    );

    // 3. Schengen Tourism (Yemeni)
    addRuleWithDocs(
      [
        "SCH", "دول منطقة الشنغن (فرنسا، ألمانيا، إسبانيا، إيطاليا...)", "تأشيرة شنغن سياحية موحدة (Type C)", "tourism",
        "YE", "الجنسية اليمنية", "ANY", "tourism",
        1, "تأشيرة موحدة عبر مراكز VFS / TLScontact (بصمات إلزامية لكافة المتقدمين فوق 12 سنة)", 90, 180, "متعددة",
        15, 25, "من 15 إلى 30 يوماً وتختلف حسب السفارة والموسم",
        1, 0, 0, "https://eur-lex.europa.eu/eli/reg/2009/810/oj",
        "VFS Global / TLScontact / BLS", "https://visa.vfsglobal.com",
        95, 40, 90, 45, "EUR",
        "European Commission - Migration & Home Affairs", "https://home-affairs.ec.europa.eu",
        "يجب تقديم الطلب لدى سفارة الوجهة الرئيسية أو أطول مدة إقامة. التأمين الطبي يجب أن يغطي 30,000 يورو كحد أدنى وشاملاً لكافة دول الشنغن."
      ],
      [
        ["أصل جواز السفر صالح لأكثر من 3 أشهر بعد المغادرة", "Passport Valid 3+ Months Post-Trip", 1, "صادر خلال آخر 10 سنوات وبه صفحتان فارغتان", "3 أشهر بعد تاريخ العودة", "جواز غير ممزق وبحالة ممتازة", 1],
        ["صورتان شخصيتان بيومترية حديثة", "2 Biometric Photos (3.5x4.5)", 1, "مقاس 3.5×4.5 سم، خلفية بيضاء ناصعة بدون نظارات", "حديثة لا تتجاوز 3 أشهر", "معايير ICAO الدولية", 2],
        ["وثيقة تأمين سفر طبي دولي تغطي 30,000 يورو", "Travel Medical Insurance (30,000 EUR)", 1, "تغطي النقل الطبي والطوارئ والمستشفيات بكافة دول الشنغن", "سارية لكامل فترة الرحلة", "وثيقة رسمية باللغة الإنجليزية صادرة من شركة معتمدة", 3],
        ["كشف حساب بنكي لآخر 3 إلى 6 أشهر مختوم", "Bank Statement 3-6 Months", 1, "مختوم من البنك يوضح حركة تغطي مصاريف الإقامة اليومية (حوالي 80 يورو يومياً)", "صادر حديثاً خلال 10 أيام", "كشف حساب رسمي مع ختم البنك", 4],
        ["خطاب تعريف بالعمل والراتب والمسمى الوظيفي", "No Objection / Employment Certificate", 1, "يوضح الراتب، الموافقة على الإجازة والعودة للعمل بعد السفر", "صادر على أوراق الشركة الرسمية", "مترجم للإنجليزية أو لغة سفارة الوجهة", 5],
        ["حجز طيران مبدئي مؤكد وحجز فندق يغطي مدة الإقامة", "Confirmed Flight & Hotel Reservation", 1, "يغطي كامل جدول الرحلة بين مدن ودول الشنغن", "متطابق مع تواريخ التأشيرة المطلوبة", "قسيمة حجز فندقي مؤكدة", 6]
      ]
    );

    // 4. Schengen Business (All)
    addRuleWithDocs(
      [
        "SCH", "دول منطقة الشنغن (فرنسا، ألمانيا، إسبانيا، إيطاليا...)", "تأشيرة شنغن أعمال ومعارض (Type C Business)", "business",
        "ALL", "كافة الجنسيات", "ANY", "business",
        1, "تأشيرة أعمال عبر مراكز VFS / TLScontact لحضور المعارض والاجتماعات التجارية", 90, 180, "متعددة",
        10, 20, "تستغرق عادة من 10 إلى 20 يوم عمل من موعد البصمة",
        1, 0, 0, "https://home-affairs.ec.europa.eu",
        "VFS Global / TLScontact / BLS", "https://visa.vfsglobal.com",
        95, 40, 100, 45, "EUR",
        "European Commission - Schengen Visa Code", "https://home-affairs.ec.europa.eu",
        "يتطلب دعوة تجارية أصلية أو إلكترونية موثقة من الشركة الأوروبية أو بطاقة دخول المعرض التجاري."
      ],
      [
        ["جواز السفر الأصلي الساري", "Original Passport", 1, "صالح لمدة 3 أشهر على الأقل بعد المغادرة", "صالح وسليم", "نسختان من صفحة البيانات", 1],
        ["دعوة تجارية رسمية من الشركة الأوروبية أو تذكرة المعرض", "Official European Business Invitation", 1, "تتضمن رقم السجل التجاري للشركة الداعية وتواريخ الاجتماعات", "صادرة حديثاً", "بصيغة PDF أو أصلية", 2],
        ["تأمين طبي شنغن بقيمة 30,000 يورو", "Schengen Medical Insurance", 1, "يغطي كامل دول الشنغن", "طوال فترة السفر", "وثيقة إنجليزية معتمدة", 3],
        ["كشف حساب بنكي + السجل التجاري المترجم", "Bank Statement & Commercial Register", 1, "لآخر 6 أشهر مختوم", "صادر خلال 10 أيام", "مترجم ومعتمد", 4]
      ]
    );

    // 5. USA B1/B2 Tourism & Business
    addRuleWithDocs(
      [
        "US", "الولايات المتحدة الأمريكية", "تأشيرة B1/B2 سياحة وأعمال وعلاج", "tourism",
        "ALL", "كافة الجنسيات", "ANY", "tourism",
        1, "تأشيرة لاصقة - تتطلب تعبئة نموذج DS-160 ومقابلة شخصية وبصمات بالسفارة", 180, 1825, "متعددة",
        30, 90, "تعتمد على أقرب موعد مقابلة متاح في السفارة الأمريكية",
        1, 1, 0, "https://ceac.state.gov/genniv/",
        "السفارة الأمريكية والقنصلية الرسمية", "https://ais.usvisa-info.com",
        185, 0, 120, 0, "USD",
        "US Department of State - Consular Affairs", "https://travel.state.gov",
        "نموذج DS-160 إلكتروني وإلزامي. المقابلة الشخصية إلزامية لمعظم الفئات العمرية (من 14 إلى 79 سنة). إثبات النية الصادقة للعودة بعد انتهاء الزيارة هو المعيار الأساسي للقبول."
      ],
      [
        ["تأكيد تعبئة نموذج DS-160 الإلكتروني بالباركود", "DS-160 Confirmation Page", 1, "صفحة التأكيد التي تحوي الباركود ورقم الطلب", "صالحة للموعد المحدد", "طباعة ورقة واضحة عالية الدقة", 1],
        ["إيصال سداد رسوم التأشيرة MRV وتأكيد الموعد", "MRV Fee Receipt & Appointment Confirmation", 1, "ورقة تأكيد الموعد الصادرة من نظام المواعيد الرسمي", "صالحة لتاريخ المقابلة", "يجب إحضار أصل الورقة إلى السفارة", 2],
        ["أصل جواز السفر الحالي والجوازات السابقة إن وجدت", "Current & Previous Passports", 1, "ساري المفعول لأكثر من 6 أشهر عن مدة الإقامة المقترحة", "ساري المفعول", "أصل الجواز بدون تلف", 3],
        ["صورة شخصية 5×5 سم خلفية بيضاء مطابقة للمواصفات", "US Visa Photo 5x5 cm (2x2 inch)", 1, "خلفية بيضاء، الوجه في المنتصف، بدون نظارات، بدون غطاء رأس إلا لدواعي دينية", "حديثة خلال آخر 6 أشهر", "صورة ورقية + رفع إلكتروني في DS-160", 4],
        ["إثباتات الملاءة المالية والروابط الأسرية والوظيفية", "Financial Ties & Employment Proof", 1, "كشف حساب بنكي، أملاك، شهادات راتب، عقود عمل لإثبات العودة", "حديث وموثق", "إحضار الأصول للمقابلة الشخصية", 5]
      ]
    );

    // 6. Saudi Arabia Tourist eVisa / GCC Resident
    addRuleWithDocs(
      [
        "SA", "المملكة العربية السعودية", "تأشيرة سياحية إلكترونية (روح السعودية)", "tourism",
        "YE", "الجنسية اليمنية", "GCC", "tourism",
        3, "تأشيرة إلكترونية فورية لمقيمي دول الخليج وحاملي تأشيرات أمريكا/شنغن/بريطانيا", 90, 365, "متعددة",
        1, 3, "إصدار فوري خلال دقائق أو حتى 48 ساعة كحد أقصى عبر المنصة الوطنية",
        0, 0, 1, "https://visa.visitsaudi.com",
        "منصة التأشيرات السعودية الرسمية (روح السعودية / نسك)", "https://visa.mofa.gov.sa",
        140, 15, 40, 35, "SAR",
        "وزارة السياحة ووزارة الخارجية السعودية", "https://visa.visitsaudi.com",
        "متاحة فورياً لحاملي إقامة سارية في أي من دول مجلس التعاون الخليجي، أو حاملي تأشيرة سارية ومستخدمة لدول الشنغن أو الولايات المتحدة أو المملكة المتحدة."
      ],
      [
        ["صورة واضحة لجواز السفر", "Passport Copy", 1, "ساري المفعول لمدة لا تقل عن 6 أشهر", "6 أشهر كحد أدنى", "صورة ملونة لصفحة البيانات", 1],
        ["صورة شخصية رقمية خلفية بيضاء", "Digital Passport Photo", 1, "حجم 200×200 بكسل كحد أدنى خلفية بيضاء", "حديثة", "صيغة JPG أو PNG", 2],
        ["صورة الإقامة الخليجية أو التأشيرة المؤهلة", "GCC Residency or Qualifying Visa", 1, "إقامة خليجية سارية المفعول لأكثر من 3 أشهر أو تأشيرة شنغن/أمريكا سارية", "سارية المفعول", "صورة هوية المقيم أو التأشيرة وختم الدخول", 3]
      ]
    );

    // 7. Saudi Arabia Umrah Visa
    addRuleWithDocs(
      [
        "SA", "المملكة العربية السعودية", "تأشيرة عمرة إلكترونية عبر منصة نسك / الوكيل المعتمد", "umrah_hajj",
        "ALL", "كافة الجنسيات", "ANY", "umrah_hajj",
        3, "تأشيرة عمرة إلكترونية صادرة عبر الوكيل المعتمد ومنصة نسك (شاملة التأمين الصحي)", 90, 90, "سفرة واحدة",
        2, 5, "تصدر خلال 48 إلى 72 ساعة عمل بعد اعتماد الباقة",
        1, 0, 1, "https://www.nusuk.sa",
        "منصة نسك / مركز التأشيرات السعودية (تأشير)", "https://vc.tasheer.com",
        115, 25, 45, 40, "SAR",
        "وزارة الحج والعمرة - المملكة العربية السعودية", "https://www.nusuk.sa",
        "تشترط وجود باقة سكن ونقل معتمدة أو تصريح عمرة عبر تطبيق نسك. في حال التقديم عبر مركز تأشير قد يتطلب أخذ الخصائص الحيوية (البصمة) عبر التطبيق أو المركز."
      ],
      [
        ["صورة ملونة واضحة لجواز السفر", "Passport Data Page", 1, "ساري المفعول لمدة لا تقل عن 6 أشهر", "6 أشهر كحد أدنى", "مسح ضوئي عالي الدقة", 1],
        ["صورة شخصية حديثة بخلفية بيضاء", "Personal Photo", 1, "مقاس 4×6 سم واضحة بدون نظارات", "حديثة", "JPG رقمي", 2],
        ["تطبيق نسك وبصمة الجوال / مركز تأشير", "Bio-enrollment / Nusuk App", 2, "قد يطلب تسجيل البصمة الحيوية عبر تطبيق Saudi Visa Bio", "حسب الجنسية والعمر", "تفعيل الحساب", 3]
      ]
    );

    // 8. Saudi Arabia Family Visit
    addRuleWithDocs(
      [
        "SA", "المملكة العربية السعودية", "تأشيرة زيارة عائلية (بناءً على طلب استقدام مصدق)", "family",
        "YE", "الجنسية اليمنية", "ANY", "family",
        1, "تأشيرة زيارة عائلية عبر القنصلية السعودية أو مراكز تساهيل/تأشير بموجب مستند تأشيرة", 90, 365, "متعددة",
        5, 14, "من 5 إلى 14 يوم عمل بعد تسليم الجواز في المركز المعتمد",
        1, 0, 0, "https://visa.mofa.gov.sa",
        "شركة تأشير / السفارة السعودية", "https://vc.tasheer.com",
        85, 65, 50, 35, "USD",
        "وزارة الخارجية السعودية - منصة التأشيرات", "https://visa.mofa.gov.sa",
        "يلزم صدور مستند التأشيرة (الرقم الصادر من الخارجية السعودية ومصدق من الغرفة التجارية أو الكفيل) وحجز موعد تساهيل/تأشير."
      ],
      [
        ["مستند طلب الزيارة العائلية الصادر والمصدق", "MOFA Family Visit Authorization", 1, "يحتوي رقم الطلب ورقم السجل والأسماء المطابقة للجواز", "صالح لمدة سنة من تاريخ الصدور", "نسخة مطبوعة", 1],
        ["أصل الجواز + صور شخصية حديثة", "Original Passport + Photos", 1, "جواز ساري لأكثر من 6 أشهر", "6 أشهر", "أصل الجواز", 2],
        ["إثبات صلة القرابة (عقد الزواج / شهادات الميلاد)", "Proof of Kinship", 1, "مصدقة من الجهات الرسمية والخارجية", "مصدقة رسمياً", "الأصل + صورة", 3],
        ["موعد البصمة في مركز تأشير + التأمين الطبي", "Tasheer Appointment & Insurance", 1, "إلزامي لجميع المتقدمين فوق 6 سنوات", "صالح لتاريخ الموعد", "حجز إلكتروني", 4]
      ]
    );

    // 9. UAE Dubai Tourist eVisa
    addRuleWithDocs(
      [
        "AE", "الإمارات العربية المتحدة", "تأشيرة سياحية إلكترونية سريعة (30 أو 60 يوماً)", "tourism",
        "ALL", "كافة الجنسيات", "ANY", "tourism",
        3, "تأشيرة إلكترونية بدون بصمة وبدون مقابلة صادرة عبر منصة GDRFA / ICP", 30, 60, "سفرة واحدة",
        1, 3, "تستغرق من 24 إلى 72 ساعة عمل وتصدر مباشرة بصيغة PDF",
        0, 0, 1, "https://smartservices.icp.gov.ae",
        "الإدارة العامة للإقامة وشؤون الأجانب / الهيئة الاتحادية", "https://gdrfad.gov.ae",
        100, 10, 30, 25, "USD",
        "الهيئة الاتحادية للهوية والجنسية والجمارك وأمن المنافذ", "https://icp.gov.ae",
        "تأشيرة إلكترونية مؤكدة برقم ملف اتحادي ورمز QR. يجب وجود تأمين سفر طبي إماراتي ساري مع التأشيرة، وجواز سفر صالح لأكثر من 6 أشهر."
      ],
      [
        ["صورة ملونة واضحة لجواز السفر", "Color Passport Copy", 1, "صفحة البيانات وصورة الإقامة إن وجدت", "ساري لأكثر من 6 أشهر", "صورة نقية غير مقصوصة الأطراف", 1],
        ["صورة شخصية حديثة بخلفية بيضاء", "Personal Photo White Background", 1, "صورة واضحة بالزي الرسمي أو المحتشم", "حديثة", "صيغة رقمية", 2],
        ["تذكرة طيران ذهاب وعودة مؤكدة", "Return Air Ticket", 1, "تذكرة مؤكدة إلى مطارات دبي أو أبوظبي أو الشارقة", "متطابقة مع فترة الزيارة", "تذكرة إلكترونية رسمية", 3]
      ]
    );

    // 10. Turkey Sticker Visa (Yemeni)
    addRuleWithDocs(
      [
        "TR", "الجمهورية التركية", "تأشيرة سياحية لاصقة عبر مركز Gateway / السفارة", "tourism",
        "YE", "الجنسية اليمنية", "ANY", "tourism",
        1, "تأشيرة لاصقة تتطلب حجز موعد وبصمات لدى مركز Gateway المعتمد", 30, 90, "سفرة واحدة",
        10, 20, "تستغرق عادة من 10 إلى 20 يوم عمل بعد تسليم الجواز",
        1, 0, 0, "https://www.konsolosluk.gov.tr",
        "Gateway Management / VFS Turkey", "https://gatewayinternational.com.tr",
        130, 35, 60, 30, "USD",
        "Ministry of Foreign Affairs of Türkiye", "https://www.mfa.gov.tr",
        "يتطلب تأمين سفر تركي معتمد يغطي مصاريف الإقامة والعلاج. يجب تقديم كشف حساب بنكي لآخر 3 أشهر برصيد كافٍ وحجز فندقي وطيران مبدئي."
      ],
      [
        ["أصل جواز السفر وصور ملونة من صفحاته", "Original Passport & Copies", 1, "ساري المفعول لأكثر من 6 أشهر بعد انتهاء التأشيرة", "6 أشهر إضافية", "أصل الجواز سليم", 1],
        ["صورتان بيومترية حديثة 5×5 سم بخلفية بيضاء", "2 Biometric Photos 5x5 cm", 1, "مطابقة للشروط القنصلية التركية بدون تعديل", "أقل من 6 أشهر", "صورتان واضحتان", 2],
        ["تأمين سفر طبي صادر من شركة معتمدة لدى السفارة التركية", "Approved Turkish Travel Health Insurance", 1, "يغطي كامل فترة السفر وتكاليف الطوارئ", "طوال مدة الإقامة", "وثيقة رسمية معتمدة من Gateway", 3],
        ["كشف حساب بنكي لآخر 3 أشهر بحركة نشطة", "3-Month Bank Statement", 1, "مختوم من البنك برصيد يغطي 50 دولار على الأقل لكل يوم إقامة", "حديث صادر خلال 10 أيام", "كشف حساب رسمي مع الختم الحي", 4],
        ["تعريف بالراتب أو السجل التجاري", "Employment Certificate / Commercial Register", 1, "موجه إلى السفارة التركية يوضح المنصب والراتب", "ساري المفعول", "مترجم إلى الإنجليزية أو التركية", 5]
      ]
    );

    // 11. Egypt Tourist & Security Clearance (Yemeni)
    addRuleWithDocs(
      [
        "EG", "جمهورية مصر العربية", "تأشيرة سياحية وتسهيل دخول وموافقة أمنية", "tourism",
        "YE", "الجنسية اليمنية", "ANY", "tourism",
        1, "تأشيرة دخول مسبقة أو موافقة أمنية وتقرير طبي معتمد للجنسيات المقيدة", 30, 90, "سفرة واحدة",
        3, 10, "من 3 إلى 10 أيام عمل عبر القنوات الرسمية أو السفارة",
        0, 0, 1, "https://visa2egypt.gov.eg",
        "السفارة المصرية / البوابة الإلكترونية / وكيل معتمد", "https://visa2egypt.gov.eg",
        90, 20, 50, 20, "USD",
        "وزارة الخارجية المصرية ومصلحة الجوازات والهجرة", "https://mfa.gov.eg",
        "للمسافرين اليمنيين: الدخول بدون موافقة مسبقة لمن هم فوق سن 50 أو دون 16 سنة، أو حاملي إقامات سارية في دول الخليج أو أمريكا أو الشنغن. بقية الفئات تحتاج موافقة أمنية أو تقرير طبي من مستشفى مصري معتمد."
      ],
      [
        ["صورة واضحة لجواز السفر صفحة البيانات", "Passport Copy", 1, "ساري المفعول لمدة لا تقل عن 6 أشهر", "6 أشهر كحد أدنى", "صورة ملونة عالية الجودة", 1],
        ["صورة شخصية حديثة بخلفية بيضاء", "Personal Photo", 1, "صورة نقية غير مستخدمة في جوازات سابقة قديمة", "حديثة", "صيغة رقمية", 2],
        ["التقرير الطبي المعتمد أو إثبات الإقامة في الخليج/الغرب", "Medical Report or Proof of Residency", 2, "مشروط حسب الفئة العمرية ونوع مسار الدخول", "ساري المفعول", "تقرير طبي أو بطاقة إقامة سارية", 3],
        ["تذكرة طيران ذهاب وعودة مؤكدة", "Confirmed Roundtrip Ticket", 1, "على خطوط الطيران المعتمدة", "سارية المفعول", "تذكرة طيران رسمية", 4]
      ]
    );

    // 12. China Business Visa
    addRuleWithDocs(
      [
        "CN", "جمهورية الصين الشعبية", "تأشيرة تجارية M / سياحية L (معارض كوانزو والتجارة)", "business",
        "ALL", "كافة الجنسيات", "ANY", "business",
        1, "تأشيرة لاصقة تتطلب دعوة رسمية من جهة صينية معتمدة وتسليم الجواز للمركز القنصلي", 30, 90, "سفرة واحدة أو متعددة",
        7, 14, "تستغرق من 7 إلى 14 يوم عمل من استلام الأوراق في المركز القنصلي",
        1, 0, 0, "https://www.visaforchina.cn",
        "Chinese Visa Application Service Center", "https://www.visaforchina.cn",
        140, 40, 80, 25, "USD",
        "Ministry of Foreign Affairs of PRC", "https://www.visaforchina.cn",
        "التأشيرة التجارية تتطلب خطاب دعوة رسمية (Invitation Letter) صادرة من شركة صينية أو إدارة المعارض (Canton Fair). كشف حساب بنكي يوضح قدرة مالية لتغطية الرحلة."
      ],
      [
        ["أصل جواز السفر وصور التأشيرات السابقة", "Original Passport", 1, "ساري لأكثر من 6 أشهر ويحتوي على صفحات بيضاء فارغة", "6 أشهر", "الجواز الأصلي", 1],
        ["خطاب دعوة تجاري رسمي من الصين (Invitation Letter)", "Official Chinese Business Invitation", 1, "صادر على مطبوعات الشركة الصينية ومختوم بالختم الأحمر الدائري", "حديث وموجه للسفارة", "خطاب دعوة أصلي أو نسخة إلكترونية واضحة", 2],
        ["السجل التجاري والبطاقة الضريبية للشركة المحلية", "Local Company Registration", 1, "إثبات صفة المتقدم وعلاقته بالنشاط التجاري", "ساري ومترجم", "نسخة مترجمة ومختومة", 3],
        ["صورتان شخصيتان حديثة مقاس 3.3×4.8 سم بخلفية بيضاء", "2 Chinese Visa Photos (3.3x4.8 cm)", 1, "بمواصفات دقيقة جداً (بدون مجوهرات أو غطاء وجه)", "حديثة", "معايير التأشيرة الصينية", 4],
        ["كشف حساب بنكي للشركة أو الفرد لآخر 6 أشهر", "Bank Statement 6 Months", 1, "يغطي تكاليف السفر والإقامة ومصاريف الصفقات", "حديث", "مختوم من البنك", 5]
      ]
    );

    // 13. Japan Short-Term Stay / eVisa
    addRuleWithDocs(
      [
        "JP", "اليابان", "تأشيرة إقامة قصيرة للسياحة والأعمال (Short-Term Stay / JAPAN eVISA)", "tourism",
        "ALL", "كافة الجنسيات", "ANY", "tourism",
        1, "تأشيرة إلكترونية (JAPAN eVISA) في الدول المؤهلة أو تأشيرة لاصقة عبر السفارة اليابانية", 90, 90, "سفرة واحدة",
        5, 10, "من 5 إلى 10 أيام عمل بعد اكتمال الملف القنصلي",
        0, 0, 1, "https://www.evisa.mofa.go.jp",
        "السفارة اليابانية / نظام JAPAN eVISA / VFS", "https://www.mofa.go.jp/j_info/visit/visa/",
        25, 30, 75, 25, "USD",
        "Ministry of Foreign Affairs of Japan (MOFA)", "https://www.mofa.go.jp",
        "تشترط السفارة اليابانية تقديم خطة رحلة يومية مفصلة (Schedule of Stay) موضحاً بها المدن والفنادق، مع إثبات القدرة المالية الكافية وكشف الحساب المختوم."
      ],
      [
        ["أصل جواز السفر (أو نسخة ملونة في حالة eVISA)", "Passport Original / Scan", 1, "ساري المفعول ويحتوي صفحتين فارغتين", "6 أشهر كحد أدنى", "مسح ضوئي ملون واضح", 1],
        ["خطة السفر اليومية المفصلة (Itinerary / Schedule of Stay)", "Daily Travel Schedule", 1, "توضح تواريخ الوصول والمغادرة والأنشطة والفنادق يومياً", "متطابقة مع حجوزات الطيران والفندق", "نموذج جدول الرحلة الرسمي لليابان", 2],
        ["كشف حساب بنكي لآخر 6 أشهر مختوم", "6-Month Bank Statement", 1, "يوضح رصيد كافٍ ومصدر دخل منتظم", "حديث خلال 15 يوماً", "ختم البنك الرسمي", 3],
        ["خطاب تعريف بالعمل والراتب + حجز الطيران والفندق", "Employment Letter & Reservations", 1, "حجوزات مؤكدة أو مبدئية بالاسم", "سارية المفعول", "نسخ باللغة الإنجليزية", 4]
      ]
    );

    // 14. Canada Visitor Visa (TRV)
    addRuleWithDocs(
      [
        "CA", "كندا", "تأشيرة الزيارة المؤقتة (Visitor Visa TRV + Biometrics)", "tourism",
        "ALL", "كافة الجنسيات", "ANY", "tourism",
        1, "تقديم إلكتروني عبر بوابة IRCC يتبعه أخذ البصمة البيومترية في مركز VFS Global", 180, 1825, "متعددة",
        25, 60, "تستغرق عادة من 4 إلى 8 أسابيع بعد إتمام البصمة البيومترية",
        1, 0, 1, "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada.html",
        "بوابة IRCC الإلكترونية + مركز VFS Global للبصمة", "https://visa.vfsglobal.com",
        185, 85, 110, 30, "CAD",
        "Immigration, Refugees and Citizenship Canada (IRCC)", "https://www.canada.ca",
        "تشمل الرسوم الحكومية 100 دولار كندي للتأشيرة + 85 دولار كندي للبصمات الحيوية (صالحة لـ 10 سنوات). يرفع الملف بالكامل إلكترونياً بصيغة PDF."
      ],
      [
        ["صورة جواز السفر الكاملة (صفحة البيانات والأختام والتأشيرات السابقة)", "Full Passport Scan", 1, "دمج كافة الصفحات المختومة في ملف PDF واحد", "ساري لأكثر من 6 أشهر", "جودة عالية ووضوح تام", 1],
        ["نموذج معلومات العائلة (IMM 5645) ونموذج الطلب (IMM 5257)", "IRCC Forms IMM 5257 & IMM 5645", 1, "تعبئة النماذج الرسمية إلكترونياً بدقة متناهية", "حديث", "نسخ PDF رسمية", 2],
        ["كشف حساب بنكي لآخر 6 أشهر + شهادات الأرصدة والروابط", "Financial Proof & Home Ties", 1, "مترجم للإنجليزية مع إرفاق السجل التجاري أو تعريف الراتب", "حديث", "مترجم ومختوم", 3],
        ["خطاب الغرض من الزيارة (Purpose of Travel / Cover Letter)", "Cover Letter & Itinerary", 1, "يشرح خطة الرحلة والتمويل وسبب العودة لبلد الإقامة", "موجه إلى IRCC", "باللغة الإنجليزية", 4]
      ]
    );

    // 15. Qatar Hayya / Tourist eVisa
    addRuleWithDocs(
      [
        "QA", "دولة قطر", "تأشيرة سياحية / منصة هيا الإلكترونية (Hayya A1 / A3)", "tourism",
        "ALL", "كافة الجنسيات", "ANY", "tourism",
        3, "تأشيرة إلكترونية عبر منصة هيا الرسمية (تسهيلات فورية لمقيمي الخليج وحاملي تأشيرات الشنغن/أمريكا)", 30, 90, "سفرة واحدة",
        2, 7, "من 48 ساعة إلى 7 أيام عمل عبر بوابة هيا",
        0, 0, 1, "https://hayya.qa",
        "منصة هيا الرسمية (Hayya Portal)", "https://hayya.qa",
        100, 0, 35, 20, "QAR",
        "Visit Qatar / منصة هيا الرسمية", "https://hayya.qa",
        "لمقيمي دول الخليج (A2) وحاملي تأشيرات الشنغن وأمريكا وبريطانيا (A3) يتم الإصدار بشكل فوري وميسر عبر منصة هيا مع حجز فندقي مؤكد عبر اكتشف قطر أو المنصة."
      ],
      [
        ["صورة ملونة لجواز السفر", "Passport Copy", 1, "ساري المفعول لمدة 6 أشهر على الأقل", "6 أشهر", "صورة واضحة", 1],
        ["صورة شخصية رقمية", "Personal Photo", 1, "خلفية بيضاء واضحة", "حديثة", "JPG / PNG", 2],
        ["حجز فندقي مؤكد وتذكرة سفر", "Confirmed Hotel & Ticket", 1, "إرفاق الحجز عبر المنصة لإصدار تصريح هيا", "متطابق مع تواريخ الرحلة", "قسيمة حجز فندقية", 3]
      ]
    );

    // 16. Oman Tourist eVisa
    addRuleWithDocs(
      [
        "OM", "سلطنة عُمان", "تأشيرة سياحية إلكترونية (شرطة عُمان السلطانية)", "tourism",
        "ALL", "كافة الجنسيات", "ANY", "tourism",
        3, "تأشيرة إلكترونية عبر البوابة الرسمية لشرطة عُمان السلطانية", 30, 90, "سفرة واحدة",
        2, 5, "من 2 إلى 5 أيام عمل إلكترونياً",
        0, 0, 1, "https://evisa.rop.gov.om",
        "البوابة الإلكترونية لشرطة عُمان السلطانية", "https://evisa.rop.gov.om",
        20, 5, 25, 10, "OMR",
        "شرطة عُمان السلطانية (ROP eVisa)", "https://evisa.rop.gov.om",
        "متاحة لمقيمي دول الخليج بشروط المهنة المعتمدة، أو بكفالة فندقية / شركة سياحة عمانية معتمدة."
      ],
      [
        ["صورة جواز السفر الساري", "Passport Scan", 1, "صالح لأكثر من 6 أشهر", "6 أشهر", "ملونة وواضحة", 1],
        ["صورة شخصية بخلفية بيضاء", "Photo White Background", 1, "مطابقة للمواصفات", "حديثة", "JPG", 2],
        ["إقامة خليجية سارية أو كفالة سياحية", "GCC Residency or Sponsor", 2, "شرط المسار الخليجي أو الكفيل العماني", "سارية المفعول", "بطاقة الإقامة من الجهتين", 3]
      ]
    );

    // 17. Jordan Tourist / Medical Entry (Yemeni)
    addRuleWithDocs(
      [
        "JO", "المملكة الأردنية الهاشمية", "تأشيرة وموافقة دخول علاجية أو سياحية", "tourism",
        "YE", "الجنسية اليمنية", "ANY", "tourism",
        1, "موافقة أمنية إلكترونية وتأشيرة دخول عبر البوابة الأردنية أو الوكلاء المعتمدين", 30, 90, "سفرة واحدة",
        3, 7, "من 3 إلى 7 أيام عمل عبر منصة وزارة الداخلية الأردنية",
        0, 0, 1, "https://eservices.moi.gov.jo",
        "وزارة الداخلية الأردنية / السفارة الأردنية", "https://eservices.moi.gov.jo",
        40, 10, 45, 15, "JOD",
        "وزارة الداخلية - المملكة الأردنية الهاشمية", "https://moi.gov.jo",
        "يجب حصول المسافر اليمني على الموافقة المسبقة قبل الصعود للطائرة (باستثناء حملة الإقامات السارية في الخليج وأمريكا وأوروبا في حالات محددة)."
      ],
      [
        ["صورة واضحة لجواز السفر", "Passport Copy", 1, "ساري المفعول لمدة 6 أشهر", "6 أشهر", "ملونة عالية الدقة", 1],
        ["حجز فندقي وتذكرة طيران ذهاب وعودة", "Hotel & Return Ticket", 1, "توضيح عنوان الإقامة في الأردن", "متطابق", "حجز مؤكد", 2],
        ["تقرير طبي أو موعد مستشفى (للتأشيرة العلاجية)", "Hospital Report (If Medical)", 2, "مطلوب في حالة السفر بغرض العلاج", "حديث", "صادر من مستشفى أردني", 3]
      ]
    );

    // 18. Malaysia eVisa / Tourist Entry
    addRuleWithDocs(
      [
        "MY", "ماليزيا", "تأشيرة سياحية / بطاقة الوصول الرقمية MDAC", "tourism",
        "ALL", "كافة الجنسيات", "ANY", "tourism",
        0, "معفي لمعظم الجنسيات مع إلزامية تعبئة بطاقة الوصول الرقمية (MDAC) قبل السفر بـ 3 أيام", 90, 90, "سفرة واحدة",
        1, 2, "إلكتروني فوري عبر بوابة الهجرة الماليزية MDAC",
        0, 0, 1, "https://imigresen-online.imi.gov.my/mdac/main",
        "إدارة الهجرة الماليزية (MDAC)", "https://www.imi.gov.my",
        0, 0, 25, 15, "USD",
        "Immigration Department of Malaysia", "https://www.imi.gov.my",
        "تمنح ماليزيا إعفاءً لمعظم الجنسيات العربية لمدة 30 إلى 90 يوماً عند الوصول مع ضرورة تعبئة نموذج MDAC وتوفر تذكرة عودة وحجز فندق."
      ],
      [
        ["تعبئة بطاقة الوصول الرقمية الماليزية MDAC", "Malaysia Digital Arrival Card (MDAC)", 1, "تعبأ إلكترونياً قبل 3 أيام من الوصول", "فوري", "إيصال PDF للعرض في المطار", 1],
        ["أصل جواز السفر صالح لأكثر من 6 أشهر", "Valid Passport 6+ Months", 1, "جواز سليم يحتوي صفحتين فارغتين", "6 أشهر", "أصل الجواز", 2],
        ["تذكرة طيران عودة وحجز فندق مؤكد", "Return Ticket & Hotel Booking", 1, "يبرز لموظف الجوازات عند الوصول", "طوال فترة الإقامة", "نسخة مطبوعة", 3]
      ]
    );

    // 19. Australia Visitor Visa (Subclass 600)
    addRuleWithDocs(
      [
        "AU", "أستراليا", "تأشيرة الزيارة الإلكترونية (Subclass 600 Tourist Stream)", "tourism",
        "ALL", "كافة الجنسيات", "ANY", "tourism",
        3, "تقديم إلكتروني كامل عبر ImmiAccount مع بصمة بيومترية في مركز VFS", 90, 365, "متعددة",
        20, 40, "من 20 إلى 40 يوم عمل بعد إتمام البصمات الحيوية",
        1, 0, 1, "https://immi.homeaffairs.gov.au",
        "بوابة ImmiAccount + مركز VFS Global", "https://immi.homeaffairs.gov.au",
        195, 45, 120, 30, "AUD",
        "Australian Department of Home Affairs", "https://immi.homeaffairs.gov.au",
        "تأشيرة إلكترونية بدون ملصق على الجواز (Label-free Visa). يتطلب رفع كافة الوثائق مترجمة للإنجليزية بالكامل وتوثيق الروابط الوظيفية والمالية."
      ],
      [
        ["جواز السفر والوثائق الشخصية مترجمة للإنجليزية", "Passport & Translated IDs", 1, "ترجمة معتمدة لكل وثيقة غير إنجليزية", "ساري 6 أشهر", "ملف PDF عالي الجودة", 1],
        ["كشف حساب بنكي لآخر 6 أشهر + تعريف العمل", "Bank Statement & Employment Proof", 1, "مترجم للإنجليزية ويوضح رصيداً يغطي تكاليف الرحلة", "حديث", "ترجمة قانونية", 2],
        ["موعد البصمات البيومترية في مركز VFS", "VFS Biometrics Collection", 1, "يصدر خطاب طلب البصمة فور تقديم الطلب الإلكتروني", "خلال 14 يوماً من الطلب", "إشعار ImmiAccount", 3]
      ]
    );
    }
  } catch (err) {
    console.warn("seedDefaultVisaEngineDataIfEmpty warning:", err);
  }

  try {
    const centersCount = (db.prepare("SELECT COUNT(*) as c FROM travel_visa_engine_application_centers").get() as any)?.c || 0;
    if (centersCount === 0) {
      const insCenter = db.prepare(`
        INSERT OR IGNORE INTO travel_visa_engine_application_centers (code, name_ar, name_en, countries_served, website_url, booking_url, service_fee_notes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const centers = [
        ["VFS", "مركز VFS Global الموحد", "VFS Global", "بريطانيا، الشنغن، كندا، أستراليا، الهند، اليابان", "https://www.vfsglobal.com", "https://visa.vfsglobal.com", "رسوم الخدمة اللوجستية والرسائل والـ VIP اختيارية"],
        ["TLS", "مركز TLScontact للتأشيرات", "TLScontact", "فرنسا، ألمانيا، سويسرا، المملكة المتحدة (مناطق محددة)", "https://www.tlscontact.com", "https://visas-fr.tlscontact.com", "يتطلب حجز موعد مسبق ودفع رسوم الخدمة إلكترونياً"],
        ["BLS", "مركز BLS International", "BLS International", "إسبانيا، البرتغال، الهند", "https://www.blsinternational.com", "https://blsspainvisa.com", "حجز موعد بصمة وتصوير بيومتري بالمركز"],
        ["TASHEER", "مراكز تأشير السعودية (تسهيل سابقاً)", "VFS Tasheer Saudi", "المملكة العربية السعودية", "https://vc.tasheer.com", "https://vc.tasheer.com", "مطلوب لبصمات الزيارة العائلية والاستقدام والعمل"],
        ["GATEWAY", "مركز Gateway Management للجمهورية التركية", "Gateway International Turkey", "الجمهورية التركية", "https://gatewayinternational.com.tr", "https://gatewayinternational.com.tr", "استلام جوازات التأشيرة التركية اللاصقة والتأمين الطبي التركي"],
        ["CHINAVAC", "مركز طلبات التأشيرة الصينية (CVASC)", "Chinese Visa Application Service Center", "جمهورية الصين الشعبية", "https://www.visaforchina.cn", "https://www.visaforchina.cn", "مراجعة الدعوات التجارية والبصمات العشرية"],
      ];
      for (const ctr of centers) insCenter.run(...ctr);
    }

    const wfCount = (db.prepare("SELECT COUNT(*) as c FROM travel_visa_engine_workflows").get() as any)?.c || 0;
    if (wfCount === 0) {
      const insWf = db.prepare(`
        INSERT INTO travel_visa_engine_workflows (flow_type, step_order, step_title_ar, step_desc_ar, estimated_hours)
        VALUES (?, ?, ?, ?, ?)
      `);
      const workflows: Array<[string, number, string, string, number]> = [
        ["embassy_sticker", 1, "مراجعة الأهلية وجمع الوثائق", "التأكد من صلاحية الجواز 6+ أشهر وكشف الحساب والترجمة المعتمدة", 24],
        ["embassy_sticker", 2, "تعبئة الاستمارة القنصلية وسداد الرسوم", "تعبئة النموذج الرسمي (مثل DS-160 / UK Gov / Schengen) وإصدار التأمين", 12],
        ["embassy_sticker", 3, "حجز موعد البصمة البيومترية / المقابلة", "تأكيد الموعد في VFS / TLS / السفارة وتجهيز ملف المقابلة", 48],
        ["embassy_sticker", 4, "تقديم الجواز والمتابعة القنصلية", "تسليم الملف ومتابعة حالة المعالجة حتى صدور القرار القنصلي", 240],
        ["embassy_sticker", 5, "استلام الجواز والتسليم للعميل", "مراجعة بيانات التأشيرة الصادرة وتسليم الجواز بسند استلام موثق", 12],
        ["evisa", 1, "استلام صورة الجواز والصورة الشخصية", "فحص جودة المسح الضوئي وصلاحية الجواز والشروط المساندة", 4],
        ["evisa", 2, "رفع الطلب عبر البوابة الحكومية الإلكترونية", "إدخال البيانات ودفع الرسوم الحكومية إلكترونياً بالبوابة الرسمية", 6],
        ["evisa", 3, "صدور التأشيرة الإلكترونية PDF / QR", "استلام الموافقة الإلكترونية ومطابقة رقم الجواز وتواريخ الصلاحية", 24],
        ["evisa", 4, "إرسال التأشيرة للعميل عبر واتساب / الطباعة", "إرسال النسخة المعتمدة للعميل مع تعليمات السفر والمنافذ", 2],
        ["visa_on_arrival", 1, "التحقق من أهلية التأشيرة عند الوصول", "التأكد من الجنسية أو الإقامة الخليجية أو التأشيرة البديلة السارية", 2],
        ["visa_on_arrival", 2, "تجهيز متطلبات المطار المساندة", "تأكيد تذكرة العودة، حجز الفندق، والتأمين الصحي، والرسوم المقررة", 4],
        ["visa_free", 1, "التحقق من الإعفاء وتعبئة بطاقة الوصول", "مثال: بطاقة MDAC الماليزية قبل 3 أيام من الوصول وتذاكر العودة", 2],
      ];
      for (const w of workflows) insWf.run(...w);
    }
  } catch (err) {
    console.warn("seedCentersAndWorkflows warning:", err);
  }
}

initVisaEngineSchema();
registerTenantSchemaInitializer(initVisaEngineSchema);

// ─────────────────────────────────────────────────────────────────────────────
// 3. API Routes
// ─────────────────────────────────────────────────────────────────────────────

// GET: Countries List
router.get("/countries", (req: Request, res: Response) => {
  initVisaEngineSchema();
  try {
    const countries = db.prepare(`
      SELECT * FROM travel_visa_engine_countries
      WHERE active = 1
      ORDER BY name_ar ASC
    `).all();
    res.json(countries);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST: Create or Update Country
router.post("/countries", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  initVisaEngineSchema();
  try {
    const {
      code,
      name_ar,
      name_en,
      region,
      flag_emoji,
      has_evisa,
      has_embassy,
      default_currency,
    } = req.body;

    if (!code || !name_ar) {
      return res.status(400).json({ error: "رمز الدولة واسمها بالعربية مطلوبان" });
    }

    const cleanCode = String(code).trim().toUpperCase();
    db.prepare(`
      INSERT INTO travel_visa_engine_countries (code, name_ar, name_en, region, flag_emoji, has_evisa, has_embassy, default_currency, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(code) DO UPDATE SET
        name_ar = excluded.name_ar,
        name_en = excluded.name_en,
        region = excluded.region,
        flag_emoji = excluded.flag_emoji,
        has_evisa = excluded.has_evisa,
        has_embassy = excluded.has_embassy,
        default_currency = excluded.default_currency,
        active = 1
    `).run(
      cleanCode,
      String(name_ar).trim(),
      String(name_en || name_ar).trim(),
      region || "other",
      flag_emoji || "🌐",
      has_evisa ? 1 : 0,
      has_embassy !== undefined ? (has_embassy ? 1 : 0) : 1,
      default_currency || "USD"
    );

    const saved = db.prepare("SELECT * FROM travel_visa_engine_countries WHERE code = ?").get(cleanCode);
    res.json({ ok: true, country: saved, message: "تم حفظ بيانات الدولة في المحرك العالمي بنجاح" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET: Categories List
router.get("/categories", (req: Request, res: Response) => {
  initVisaEngineSchema();
  try {
    const cats = db.prepare(`
      SELECT * FROM travel_visa_engine_categories
      ORDER BY id ASC
    `).all();
    res.json(cats);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET: All Rules with Document Counts & Country Details
router.get("/rules", (req: Request, res: Response) => {
  initVisaEngineSchema();
  try {
    const { country, nationality, category } = req.query;
    let sql = `
      SELECT r.*,
        (SELECT COUNT(*) FROM travel_visa_engine_rule_documents WHERE rule_id = r.id) as documents_count,
        (SELECT COUNT(*) FROM travel_visa_engine_rule_documents WHERE rule_id = r.id AND is_mandatory = 1) as mandatory_docs_count,
        c.flag_emoji, c.region as country_region
      FROM travel_visa_engine_rules r
      LEFT JOIN travel_visa_engine_countries c ON c.code = r.country_code
      WHERE r.active = 1
    `;
    const params: any[] = [];

    if (country) {
      sql += " AND (r.country_code = ? OR r.country_name_ar LIKE ?)";
      params.push(country, `%${country}%`);
    }
    if (nationality) {
      sql += " AND (r.nationality_code = ? OR r.nationality_code = 'ALL')";
      params.push(nationality);
    }
    if (category) {
      sql += " AND r.visa_category_code = ?";
      params.push(category);
    }

    sql += " ORDER BY r.country_name_ar ASC, r.visa_type ASC";

    const rules = db.prepare(sql).all(...params);
    res.json(rules);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET: Single Rule Details with full checklist of documents
router.get("/rules/:id", (req: Request, res: Response) => {
  initVisaEngineSchema();
  try {
    const rule = db.prepare(`
      SELECT r.*, c.flag_emoji, c.name_en as country_name_en, c.region as country_region
      FROM travel_visa_engine_rules r
      LEFT JOIN travel_visa_engine_countries c ON c.code = r.country_code
      WHERE r.id = ?
    `).get(req.params.id) as any;

    if (!rule) {
      return res.status(404).json({ error: "قاعدة التأشيرة غير موجودة" });
    }

    const documents = db.prepare(`
      SELECT * FROM travel_visa_engine_rule_documents
      WHERE rule_id = ?
      ORDER BY sort_order ASC, is_mandatory DESC, id ASC
    `).all(req.params.id);

    const versions = db.prepare(`
      SELECT * FROM travel_visa_engine_rule_versions
      WHERE rule_id = ?
      ORDER BY version_number DESC, id DESC
    `).all(req.params.id);

    res.json({
      ...rule,
      documents,
      versions
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET: Rule Version History
router.get("/rules/:id/versions", (req: Request, res: Response) => {
  initVisaEngineSchema();
  try {
    const versions = db.prepare(`
      SELECT * FROM travel_visa_engine_rule_versions
      WHERE rule_id = ?
      ORDER BY version_number DESC, id DESC
    `).all(req.params.id);
    res.json(versions);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST: Add document requirement to a rule
router.post("/rules/:id/documents", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  initVisaEngineSchema();
  try {
    const ruleId = Number(req.params.id);
    const {
      doc_id,
      document_name_ar,
      document_name_en,
      is_mandatory,
      condition_note,
      validity_requirement,
      sample_hint,
      sort_order
    } = req.body;

    if (!document_name_ar) {
      return res.status(400).json({ error: "اسم المستند المطلوب بالعربية حقل إلزامي" });
    }

    if (doc_id) {
      db.prepare(`
        UPDATE travel_visa_engine_rule_documents SET
          document_name_ar = ?, document_name_en = ?, is_mandatory = ?,
          condition_note = ?, validity_requirement = ?, sample_hint = ?, sort_order = ?
        WHERE id = ? AND rule_id = ?
      `).run(
        document_name_ar,
        document_name_en || "",
        is_mandatory !== undefined ? Number(is_mandatory) : 1,
        condition_note || "",
        validity_requirement || "",
        sample_hint || "",
        Number(sort_order) || 1,
        Number(doc_id),
        ruleId
      );
      res.json({ ok: true, id: Number(doc_id), message: "تم تحديث المستند بنجاح" });
    } else {
      const nextOrder = ((db.prepare("SELECT MAX(sort_order) as m FROM travel_visa_engine_rule_documents WHERE rule_id = ?").get(ruleId) as any)?.m || 0) + 1;
      const info = db.prepare(`
        INSERT INTO travel_visa_engine_rule_documents (
          rule_id, document_name_ar, document_name_en, is_mandatory,
          condition_note, validity_requirement, sample_hint, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        ruleId,
        document_name_ar,
        document_name_en || "",
        is_mandatory !== undefined ? Number(is_mandatory) : 1,
        condition_note || "",
        validity_requirement || "",
        sample_hint || "",
        Number(sort_order) || nextOrder
      );
      res.json({ ok: true, id: info.lastInsertRowid, message: "تمت إضافة المستند إلى القائمة المشروطة بنجاح" });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE: Document from a rule
router.delete("/rules/:ruleId/documents/:docId", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  initVisaEngineSchema();
  try {
    db.prepare("DELETE FROM travel_visa_engine_rule_documents WHERE id = ? AND rule_id = ?")
      .run(Number(req.params.docId), Number(req.params.ruleId));
    res.json({ ok: true, message: "تم حذف المستند من قائمة المتطلبات" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. CORE ENGINE: Visa Eligibility & Requirements Checker
// ─────────────────────────────────────────────────────────────────────────────
router.post("/check-eligibility", (req: Request, res: Response) => {
  initVisaEngineSchema();
  try {
    const {
      destination_country,
      passenger_nationality,
      residence_country,
      visa_category,
      travel_purpose,
      passenger_age,
      passport_expiry_months,
      has_valid_us_uk_schengen_visa
    } = req.body;

    if (!destination_country) {
      return res.status(400).json({ error: "يرجى تحديد دولة الوجهة المطلوبة" });
    }

    const natCode = (passenger_nationality || "YE").toUpperCase();
    const destCode = String(destination_country).toUpperCase();
    const resCode = (residence_country || "ANY").toUpperCase();
    const catCode = (visa_category || "tourism").toLowerCase();
    const age = Number(passenger_age) || 30;

    // 1. Hierarchical Rule Lookup Priority:
    // (1) Country + Category + Exact Nationality
    // (2) Country + Category + ALL Nationalities
    // (3) Country + Exact Nationality (any category)
    // (4) Country + ALL Nationalities (any category)
    const findRule = (withCategory: boolean, targetNat: string) => {
      if (withCategory) {
        return db.prepare(`
          SELECT r.*, c.flag_emoji, c.name_en as country_name_en, c.region as country_region
          FROM travel_visa_engine_rules r
          LEFT JOIN travel_visa_engine_countries c ON c.code = r.country_code
          WHERE (r.country_code = ? OR r.country_name_ar LIKE ?)
            AND r.visa_category_code = ?
            AND r.nationality_code = ?
            AND r.active = 1
          ORDER BY r.id DESC
          LIMIT 1
        `).get(destCode, `%${destination_country}%`, catCode, targetNat) as any;
      }
      return db.prepare(`
        SELECT r.*, c.flag_emoji, c.name_en as country_name_en, c.region as country_region
        FROM travel_visa_engine_rules r
        LEFT JOIN travel_visa_engine_countries c ON c.code = r.country_code
        WHERE (r.country_code = ? OR r.country_name_ar LIKE ?)
          AND r.nationality_code = ?
          AND r.active = 1
        ORDER BY r.id DESC
        LIMIT 1
      `).get(destCode, `%${destination_country}%`, targetNat) as any;
    };

    let matchedRule =
      findRule(true, natCode) ||
      findRule(true, "ALL") ||
      findRule(false, natCode) ||
      findRule(false, "ALL");

    // Fallback if country exists in database but has no specific rule yet
    if (!matchedRule) {
      const countryInfo = db.prepare(`
        SELECT * FROM travel_visa_engine_countries WHERE code = ? OR name_ar LIKE ? LIMIT 1
      `).get(destCode, `%${destination_country}%`) as any;

      const catInfo = db.prepare(`
        SELECT * FROM travel_visa_engine_categories WHERE code = ? LIMIT 1
      `).get(catCode) as any;

      matchedRule = {
        id: 0,
        country_code: countryInfo?.code || destCode,
        country_name_ar: countryInfo?.name_ar || destination_country,
        country_name_en: countryInfo?.name_en || destination_country,
        flag_emoji: countryInfo?.flag_emoji || "🌐",
        visa_type: catInfo?.name_ar || "تأشيرة دخول رسمية مسبقة",
        visa_category_code: catCode,
        nationality_code: natCode,
        nationality_name_ar: natCode === "YE" ? "الجنسية اليمنية" : "الجنسية المحددة",
        requires_visa: countryInfo?.has_evisa ? 3 : 1,
        visa_status_text: countryInfo?.has_evisa
          ? "تأشيرة إلكترونية أو تقديم رسمي عبر القنصلية"
          : "تأشيرة رسمية مطلوبة مسبقاً عبر السفارة",
        stay_duration_days: 30,
        validity_duration_days: 90,
        entry_type: "سفرة واحدة",
        processing_time_min_days: 7,
        processing_time_max_days: 15,
        processing_time_notes: "تستغرق المعالجة من أسبوع إلى أسبوعين عمل",
        biometrics_required: countryInfo?.has_evisa ? 0 : 1,
        interview_required: 0,
        evisa_available: countryInfo?.has_evisa ? 1 : 0,
        evisa_portal_url: "",
        application_center: "السفارة أو المركز القنصلي المعتمد",
        center_website_url: "",
        embassy_official_fee: 100,
        center_fee: 30,
        agency_service_fee: 50,
        insurance_fee: 25,
        fee_currency: countryInfo?.default_currency || "USD",
        source_name: "القواعد القنصلية العامة المعتمدة",
        source_url: "",
        verified_at: new Date().toISOString().slice(0, 10),
        verified_by: "فريق الإشراف القنصلي",
        guidance_notes: "يجب تقديم أصل جواز السفر ساري لمدة 6 أشهر مع كشف حساب بنكي وحجوزات سفر مؤكدة."
      };
    }

    // 2. Load Checklist of documents
    let documents: any[] = [];
    if (matchedRule.id > 0) {
      documents = db.prepare(`
        SELECT * FROM travel_visa_engine_rule_documents
        WHERE rule_id = ?
        ORDER BY sort_order ASC, is_mandatory DESC, id ASC
      `).all(matchedRule.id);
    }

    if (documents.length === 0) {
      documents = [
        { id: 101, document_name_ar: "أصل جواز السفر صالح لأكثر من 6 أشهر", document_name_en: "Original Passport (6+ Months)", is_mandatory: 1, condition_note: "صفحتان فارغتان على الأقل", validity_requirement: "6 أشهر على الأقل", sample_hint: "صورة صفحة البيانات" },
        { id: 102, document_name_ar: "صورتان شخصيتان بخلفية بيضاء حديثة", document_name_en: "2 Passport Size Photos", is_mandatory: 1, condition_note: "بدون نظارات وبخلفية بيضاء", validity_requirement: "حديثة خلال آخر 6 أشهر", sample_hint: "مقاس 3.5×4.5 أو 5×5 سم" },
        { id: 103, document_name_ar: "كشف حساب بنكي رسمي مختوم لآخر 3 إلى 6 أشهر", document_name_en: "Official Bank Statement", is_mandatory: 1, condition_note: "يغطي تكاليف الإقامة والسياحة", validity_requirement: "صادر خلال 10 أيام", sample_hint: "مختوم من البنك" },
        { id: 104, document_name_ar: "حجز طيران مبدئي ذهاب وعودة", document_name_en: "Flight Reservation", is_mandatory: 1, condition_note: "برمز حجز PNR ساري المفعول", validity_requirement: "ساري وقت التقديم", sample_hint: "مسار الرحلة الكامل" },
        { id: 105, document_name_ar: "حجز فندق مؤكد يغطي فترة الإقامة أو خطاب دعوة", document_name_en: "Hotel Booking / Invitation", is_mandatory: 1, condition_note: "متطابق مع تواريخ الرحلة", validity_requirement: "مطابق للتواريخ", sample_hint: "قسيمة فندقية مؤكدة" },
        { id: 106, document_name_ar: "تعريف بالعمل والراتب أو السجل التجاري", document_name_en: "Employment Certificate / CR", is_mandatory: 1, condition_note: "موجه إلى الجهة القنصلية", validity_requirement: "ساري ومختوم", sample_hint: "مترجم ومختوم" },
      ];
    }

    // 3. Dynamic Age, Residency & Conditional Exemptions Evaluator
    let evaluatedStatus = matchedRule.requires_visa;
    let evaluatedStatusText = matchedRule.visa_status_text;
    const exemptionsApplied: string[] = [];
    const alerts: string[] = [];

    if (age < 12) {
      exemptionsApplied.push("إعفاء من البصمة البيومترية للأطفال دون سن 12 عاماً في معظم السفارات ومراكز الشنغن.");
    }
    if (age < 18) {
      alerts.push("⚠️ مسافر قاصر (دون 18 عاماً): تشترط السفارات إرفاق موافقة خطية موثقة من الوالدين وشهادة الميلاد.");
    }
    if (age >= 80) {
      exemptionsApplied.push("إعفاء محتمل من المقابلة الشخصية والبصمات لكبار السن (فوق 80 سنة) حسب لوائح السفارة.");
    }

    // GCC Residency facilitation for GCC destinations
    if (["GCC", "SA", "AE", "QA", "OM", "BH", "KW"].includes(resCode) && ["SA", "AE", "QA", "OM", "BH"].includes(matchedRule.country_code)) {
      evaluatedStatus = 3;
      evaluatedStatusText = "تأشيرة إلكترونية سريعة وفورية لمقيمي دول مجلس التعاون الخليجي";
      exemptionsApplied.push("تسهيل الإقامة الخليجية: إصدار إلكتروني فوري دون الحاجة لمراجعة السفارة (يشترط سريان الإقامة 3+ أشهر).");
    }

    // Valid Western Visa Facilitation (US, UK, Schengen holders)
    if (has_valid_us_uk_schengen_visa && ["SA", "TR", "EG", "QA", "OM"].includes(matchedRule.country_code)) {
      if (evaluatedStatus !== 0) {
        evaluatedStatus = matchedRule.country_code === "EG" ? 2 : 3;
      }
      evaluatedStatusText = "تأشيرة إلكترونية أو عند الوصول لحاملي تأشيرات أمريكا / الشنغن / بريطانيا السارية والمستخدمة";
      exemptionsApplied.push("ميزة التأشيرة البديلة (US/UK/Schengen): مؤهل للمسار السريع أو التأشيرة الإلكترونية/المطار.");
    }

    // Category-specific reminder
    if (catCode === "study" && !matchedRule.visa_type.includes("دراسة")) {
      alerts.push("🎓 لغرض الدراسة: يجب إرفاق خطاب القبول الجامعي الرسمي غير المشروط وإثبات الكفالة المالية.");
    } else if (catCode === "medical" && !matchedRule.visa_type.includes("علاج")) {
      alerts.push("🏥 لغرض العلاج: يجب إرفاق تقرير طبي حديث ورسالة قبول وموعد من المستشفى في بلد الوجهة.");
    } else if (catCode === "work" && !matchedRule.visa_type.includes("عمل")) {
      alerts.push("🏢 لغرض العمل: يلزم توفر عقد عمل مصدق وتصريح العمل/رقم الكفالة الصادر من وزارة العمل بالوجهة.");
    }

    // Passport Validity Alert
    if (passport_expiry_months !== undefined && Number(passport_expiry_months) < 6) {
      alerts.push("⚠️ تحذير حرج: صلاحية جواز السفر أقل من 6 أشهر! تشترط معظم السفارات وشركات الطيران 6 أشهر على الأقل لتجنب الرفض أو المنع من الصعود.");
    }

    // 4. Financial Calculations Breakdown
    const embassyFee = Number(matchedRule.embassy_official_fee) || 0;
    const centerFee = Number(matchedRule.center_fee) || 0;
    const agencyServiceFee = Number(matchedRule.agency_service_fee) || 0;
    const insuranceFee = Number(matchedRule.insurance_fee) || 0;
    const totalCostPrice = embassyFee + centerFee + insuranceFee;
    const suggestedSellingPrice = totalCostPrice + agencyServiceFee;
    const netProfitMargin = agencyServiceFee;

    // 5. Build Comprehensive Output
    const result = {
      ok: true,
      query: {
        destination_country,
        passenger_nationality: natCode,
        residence_country: resCode,
        visa_category: catCode,
        travel_purpose: travel_purpose || "سياحة عامة",
        passenger_age: age,
      },
      eligibility: {
        requires_visa: evaluatedStatus,
        status_code: evaluatedStatus === 0 ? "visa_free" : evaluatedStatus === 2 ? "visa_on_arrival" : evaluatedStatus === 3 ? "evisa" : "embassy_sticker",
        status_badge_ar: evaluatedStatus === 0 ? "معفي من التأشيرة (Visa-Free) 🟢" : evaluatedStatus === 2 ? "تأشيرة عند الوصول (VOA) 🟡" : evaluatedStatus === 3 ? "تأشيرة إلكترونية (eVisa) 🚀" : "تأشيرة لاصقة مسبقة (Embassy) 🏛️",
        status_text: evaluatedStatusText,
        recommendation: evaluatedStatus === 3
          ? "يتم التقديم إلكترونياً عبر المنصة الرسمية وتسليم الملف خلال 24-72 ساعة عمل دون الحاجة للحضور الشخصي."
          : evaluatedStatus === 0
            ? "لا يتطلب إصدار تأشيرة مسبقة. يكفي توفر جواز سفر ساري وتذكرة عودة وحجز فندق وبطاقة الوصول الرقمية عند السفر."
            : evaluatedStatus === 2
              ? "مؤهل للحصول على تأشيرة عند الوصول أو عبر المسار السريع بالمطار بشرط توفر الجواز الساري والحجوزات والوثائق الداعمة."
              : "يتطلب تجهيز ملف المستندات كاملاً وحجز موعد رسمي لدى السفارة أو مركز التأشيرات المعتمد لأخذ البصمات البيومترية."
      },
      rule: {
        id: matchedRule.id,
        country_code: matchedRule.country_code,
        country_name_ar: matchedRule.country_name_ar,
        country_name_en: matchedRule.country_name_en,
        flag_emoji: matchedRule.flag_emoji,
        visa_type: matchedRule.visa_type,
        visa_category_code: matchedRule.visa_category_code || catCode,
        stay_duration_days: matchedRule.stay_duration_days,
        validity_duration_days: matchedRule.validity_duration_days,
        entry_type: matchedRule.entry_type,
        biometrics_required: matchedRule.biometrics_required,
        interview_required: matchedRule.interview_required,
        evisa_available: matchedRule.evisa_available,
        evisa_portal_url: matchedRule.evisa_portal_url,
        application_center: matchedRule.application_center,
        center_website_url: matchedRule.center_website_url,
        guidance_notes: matchedRule.guidance_notes,
      },
      processing: {
        min_days: matchedRule.processing_time_min_days,
        max_days: matchedRule.processing_time_max_days,
        notes: matchedRule.processing_time_notes,
        published_timeline: `من ${matchedRule.processing_time_min_days} إلى ${matchedRule.processing_time_max_days} يوم عمل رسمياً`,
      },
      fees: {
        embassy_official_fee: embassyFee,
        center_fee: centerFee,
        insurance_fee: insuranceFee,
        agency_service_fee: agencyServiceFee,
        total_cost_price: totalCostPrice,
        suggested_selling_price: suggestedSellingPrice,
        net_profit_margin: netProfitMargin,
        currency: matchedRule.fee_currency || "USD",
        breakdown_text: `رسوم السفارة: ${embassyFee} + رسوم المركز: ${centerFee} + التأمين: ${insuranceFee} + أتعاب الوكالة: ${agencyServiceFee} = ${suggestedSellingPrice} ${matchedRule.fee_currency || "USD"}`
      },
      documents: documents.map((doc) => ({
        id: doc.id,
        name: doc.document_name_ar,
        name_en: doc.document_name_en,
        is_mandatory: doc.is_mandatory,
        type_label: doc.is_mandatory === 1 ? "إلزامي (Mandatory)" : doc.is_mandatory === 2 ? "مشروط / بديل (Conditional)" : "اختياري داعم (Optional)",
        condition_note: doc.condition_note,
        validity_requirement: doc.validity_requirement,
        sample_hint: doc.sample_hint
      })),
      exemptions_applied: exemptionsApplied,
      alerts,
      workflow_steps: db.prepare(`
        SELECT step_order, step_title_ar, step_desc_ar, estimated_hours
        FROM travel_visa_engine_workflows
        WHERE flow_type = ?
        ORDER BY step_order ASC
      `).all(evaluatedStatus === 0 ? "visa_free" : evaluatedStatus === 2 ? "visa_on_arrival" : evaluatedStatus === 3 ? "evisa" : "embassy_sticker"),
      source_verification: {
        source_name: matchedRule.source_name,
        source_url: matchedRule.source_url,
        verified_at: matchedRule.verified_at,
        verified_by: matchedRule.verified_by,
        disclaimer: "تنبيه إرشادي موثق: معلومات المتطلبات والرسوم مبنية على اللوائح الرسمية الصادرة من الجهات القنصلية، وتخضع للتحديث الدوري من قِبل وزارات الخارجية والمصالح القنصلية. لا تعتبر نتيجة هذا الفحص ضماناً لصدور التأشيرة؛ فالقرار النهائي يعود للسلطات المختصة."
      }
    };

    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. Create Transaction from Engine Checklist (Integrated with Accounting & Visas)
// ─────────────────────────────────────────────────────────────────────────────
router.post("/create-transaction", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  try {
    const {
      customer_id,
      passenger_id,
      country,
      visa_type,
      cost_price,
      selling_price,
      embassy_fees,
      office_fees,
      extra_services_fees,
      agency_commission,
      currency,
      payment_method,
      paid_amount,
      supplier_office_id,
      supplier_office_name,
      duration_days,
      notes,
      expected_travel_date,
      application_center,
      responsible_employee
    } = req.body;

    if (!country) {
      return res.status(400).json({ error: "اسم الدولة مطلوب لفتح المعاملة" });
    }

    const countVouchers = ((db.prepare("SELECT COUNT(*) as c FROM travel_visas").get() as any)?.c || 0) + 1;
    const currentYear = new Date().getFullYear();
    const visaNumber = `VSA-${String(countVouchers).padStart(5, "0")}`;
    const voucherNo = `0${currentYear}/1921-${countVouchers}`;

    const sell = Number(selling_price) || 0;
    const cost = Number(cost_price) || 0;
    const comm = agency_commission !== undefined ? Number(agency_commission) : Math.max(0, sell - cost);
    const payMethod = payment_method || (customer_id ? "credit" : "cash");
    const paid = payMethod === "cash" || payMethod === "bank" ? sell : Number(paid_amount || 0);
    const rem = Math.max(0, sell - paid);
    const payStatus = rem <= 0 && sell > 0 ? "paid" : paid > 0 ? "partial" : "unpaid";
    const visaCurrency = currency || "USD";
    const appDate = getBusinessDate("travel");

    const info = db.prepare(`
      INSERT INTO travel_visas (
        visa_number, application_number, customer_id, passenger_id, country, visa_type,
        status, application_date, cost_price, selling_price, embassy_fees, office_fees,
        extra_services_fees, agency_commission, commission_currency, notes,
        expected_travel_date, duration_days, responsible_employee,
        embassy_entity, supplier_office_id, supplier_office_name, supplier_agent,
        service_voucher_no, paid_amount, remaining_balance,
        customer_currency, supplier_currency, payment_method, payment_status,
        supplier_payment_method, supplier_payment_status, supplier_paid_amount, supplier_remaining_balance
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        'in_office', ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        'credit', 'unpaid', 0, ?
      )
    `).run(
      visaNumber,
      visaNumber,
      customer_id ? Number(customer_id) : null,
      passenger_id ? Number(passenger_id) : null,
      country,
      visa_type || "تأشيرة سياحية",
      appDate,
      cost,
      sell,
      Number(embassy_fees) || 0,
      Number(office_fees) || 0,
      Number(extra_services_fees) || 0,
      comm,
      visaCurrency,
      notes || "تم إنشاء المعاملة عبر محرك إدارة التأشيرات العالمي (Global Visa Engine)",
      expected_travel_date || null,
      Number(duration_days) || 30,
      responsible_employee || user.name || "الموظف المسؤول",
      application_center || "الجهة المعتمدة",
      supplier_office_id ? Number(supplier_office_id) : null,
      supplier_office_name || null,
      supplier_office_name || application_center || null,
      voucherNo,
      paid,
      rem,
      visaCurrency,
      visaCurrency,
      payMethod,
      payStatus,
      cost
    );

    const insertedId = Number(info.lastInsertRowid);

    // Sync double-entry accounting journal if there is financial value
    if (sell > 0 || cost > 0) {
      try {
        const custAcc = getCustomerAccountCode(customer_id);
        const suppAcc = getSupplierAccountCode(supplier_office_name || supplier_office_id);
        const lines = buildTravelJournalLines({
          sell,
          cost,
          custPayMethod: payMethod,
          paid,
          suppPayMethod: "credit",
          sPaid: 0,
          custAcc,
          suppAcc,
          revenueAcc: "43001",
          expenseAcc: "53000",
          custCur: visaCurrency,
          suppCur: visaCurrency,
          custStmt: `رسوم معاملة ${visa_type || "تأشيرة"} (${country}) - ${visaNumber}`,
          suppStmt: `تكلفة معاملة ${visa_type || "تأشيرة"} (${country}) - ${visaNumber}`
        });
        syncJournalEntryForSource({
          sourceType: "visa",
          sourceId: insertedId,
          entryDate: appDate,
          description: `معاملة تأشيرة عبر المحرك العالمي - ${country} - ${visaNumber}`,
          lines,
          referenceNo: visaNumber,
          currency: visaCurrency
        });
      } catch (jErr) {
        console.warn("Journal sync skipped/warning on engine visa create:", jErr);
      }
    }

    const newRecord = db.prepare("SELECT * FROM travel_visas WHERE id = ?").get(insertedId);
    try {
      db.prepare(`
        INSERT INTO travel_visa_engine_status_history (visa_id, old_status, new_status, note, changed_by)
        VALUES (?, NULL, 'in_office', ?, ?)
      `).run(
        insertedId,
        `تم فتح المعاملة عبر محرك التأشيرات العالمي (${country} - ${visa_type || "تأشيرة"})`,
        user.name || "النظام"
      );
    } catch {}
    res.json({
      ok: true,
      message: "تم إنشاء معاملة التأشيرة بنجاح وربطها بمحرك التأشيرات العالمي والنظام المحاسبي",
      transaction: newRecord
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST: Add or update rule (and optionally initial documents + version tracking)
router.post("/rules", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  initVisaEngineSchema();
  try {
    const {
      id,
      country_code,
      country_name_ar,
      visa_type,
      visa_category_code,
      nationality_code,
      nationality_name_ar,
      residence_country,
      requires_visa,
      visa_status_text,
      stay_duration_days,
      validity_duration_days,
      entry_type,
      processing_time_min_days,
      processing_time_max_days,
      processing_time_notes,
      biometrics_required,
      interview_required,
      evisa_available,
      evisa_portal_url,
      application_center,
      center_website_url,
      embassy_official_fee,
      center_fee,
      agency_service_fee,
      insurance_fee,
      fee_currency,
      source_name,
      source_url,
      guidance_notes,
      documents,
      change_summary
    } = req.body;

    if (!country_code || !country_name_ar || !visa_type) {
      return res.status(400).json({ error: "كود الدولة، اسمها، ونوع التأشيرة بيانات مطلوبة" });
    }

    let targetRuleId = id ? Number(id) : 0;

    if (id) {
      db.prepare(`
        UPDATE travel_visa_engine_rules SET
          country_code = ?, country_name_ar = ?, visa_type = ?, visa_category_code = ?,
          nationality_code = ?, nationality_name_ar = ?, residence_country = ?,
          requires_visa = ?, visa_status_text = ?,
          stay_duration_days = ?, validity_duration_days = ?, entry_type = ?,
          processing_time_min_days = ?, processing_time_max_days = ?, processing_time_notes = ?,
          biometrics_required = ?, interview_required = ?, evisa_available = ?, evisa_portal_url = ?,
          application_center = ?, center_website_url = ?,
          embassy_official_fee = ?, center_fee = ?, agency_service_fee = ?, insurance_fee = ?, fee_currency = ?,
          source_name = ?, source_url = ?, guidance_notes = ?, verified_at = datetime('now', 'localtime'), verified_by = ?
        WHERE id = ?
      `).run(
        String(country_code).toUpperCase(), country_name_ar, visa_type, visa_category_code || "tourism",
        String(nationality_code || "ALL").toUpperCase(), nationality_name_ar || "كافة الجنسيات", residence_country || "ANY",
        requires_visa !== undefined ? Number(requires_visa) : 1, visa_status_text || "تأشيرة مطلوبة",
        Number(stay_duration_days) || 30, Number(validity_duration_days) || 90, entry_type || "سفرة واحدة",
        Number(processing_time_min_days) || 5, Number(processing_time_max_days) || 15, processing_time_notes || "",
        biometrics_required ? 1 : 0, interview_required ? 1 : 0, evisa_available ? 1 : 0, evisa_portal_url || "",
        application_center || "الجهة المعتمدة", center_website_url || "",
        Number(embassy_official_fee) || 0, Number(center_fee) || 0, Number(agency_service_fee) || 0, Number(insurance_fee) || 0, fee_currency || "USD",
        source_name || "", source_url || "", guidance_notes || "", user.name || "مدير النظام",
        targetRuleId
      );

      const prevVer = (db.prepare("SELECT MAX(version_number) as v FROM travel_visa_engine_rule_versions WHERE rule_id = ?").get(targetRuleId) as any)?.v || 0;
      db.prepare(`
        INSERT INTO travel_visa_engine_rule_versions (rule_id, version_number, change_summary, snapshot_json, updated_by)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        targetRuleId,
        prevVer + 1,
        change_summary || "تحديث بيانات ومتطلبات ورسوم القاعدة القنصلية",
        JSON.stringify(req.body),
        user.name || "مدير النظام"
      );

      res.json({ ok: true, id: targetRuleId, message: "تم تحديث قاعدة متطلبات التأشيرة بنجاح" });
    } else {
      const ins = db.prepare(`
        INSERT INTO travel_visa_engine_rules (
          country_code, country_name_ar, visa_type, visa_category_code,
          nationality_code, nationality_name_ar, residence_country,
          requires_visa, visa_status_text,
          stay_duration_days, validity_duration_days, entry_type,
          processing_time_min_days, processing_time_max_days, processing_time_notes,
          biometrics_required, interview_required, evisa_available, evisa_portal_url,
          application_center, center_website_url,
          embassy_official_fee, center_fee, agency_service_fee, insurance_fee, fee_currency,
          source_name, source_url, guidance_notes, verified_by
        ) VALUES (
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?
        )
      `).run(
        String(country_code).toUpperCase(), country_name_ar, visa_type, visa_category_code || "tourism",
        String(nationality_code || "ALL").toUpperCase(), nationality_name_ar || "كافة الجنسيات", residence_country || "ANY",
        requires_visa !== undefined ? Number(requires_visa) : 1, visa_status_text || "تأشيرة مطلوبة",
        Number(stay_duration_days) || 30, Number(validity_duration_days) || 90, entry_type || "سفرة واحدة",
        Number(processing_time_min_days) || 5, Number(processing_time_max_days) || 15, processing_time_notes || "",
        biometrics_required ? 1 : 0, interview_required ? 1 : 0, evisa_available ? 1 : 0, evisa_portal_url || "",
        application_center || "الجهة المعتمدة", center_website_url || "",
        Number(embassy_official_fee) || 0, Number(center_fee) || 0, Number(agency_service_fee) || 0, Number(insurance_fee) || 0, fee_currency || "USD",
        source_name || "", source_url || "", guidance_notes || "", user.name || "مدير النظام"
      );

      targetRuleId = Number(ins.lastInsertRowid);

      if (Array.isArray(documents) && documents.length > 0) {
        const docStmt = db.prepare(`
          INSERT INTO travel_visa_engine_rule_documents (
            rule_id, document_name_ar, document_name_en, is_mandatory,
            condition_note, validity_requirement, sample_hint, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        documents.forEach((doc: any, idx: number) => {
          if (doc?.document_name_ar) {
            docStmt.run(
              targetRuleId,
              doc.document_name_ar,
              doc.document_name_en || "",
              doc.is_mandatory !== undefined ? Number(doc.is_mandatory) : 1,
              doc.condition_note || "",
              doc.validity_requirement || "",
              doc.sample_hint || "",
              idx + 1
            );
          }
        });
      }

      db.prepare(`
        INSERT INTO travel_visa_engine_rule_versions (rule_id, version_number, change_summary, snapshot_json, updated_by)
        VALUES (?, 1, ?, ?, ?)
      `).run(
        targetRuleId,
        change_summary || "إنشاء قاعدة قنصلية جديدة",
        JSON.stringify(req.body),
        user.name || "مدير النظام"
      );

      res.json({ ok: true, id: targetRuleId, message: "تمت إضافة قاعدة التأشيرة بنجاح" });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE: Rule
router.delete("/rules/:id", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  try {
    db.prepare("DELETE FROM travel_visa_engine_rule_documents WHERE rule_id = ?").run(req.params.id);
    db.prepare("DELETE FROM travel_visa_engine_rule_versions WHERE rule_id = ?").run(req.params.id);
    db.prepare("DELETE FROM travel_visa_engine_rules WHERE id = ?").run(req.params.id);
    res.json({ ok: true, message: "تم حذف قاعدة التأشيرة" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. Application Centers, Appointments & Status History Endpoints
// ─────────────────────────────────────────────────────────────────────────────
router.get("/application-centers", (req: Request, res: Response) => {
  initVisaEngineSchema();
  try {
    const centers = db.prepare("SELECT * FROM travel_visa_engine_application_centers WHERE active = 1 ORDER BY id ASC").all();
    res.json(centers);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/application-centers", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initVisaEngineSchema();
  try {
    const { code, name_ar, name_en, countries_served, website_url, booking_url, service_fee_notes } = req.body;
    if (!code || !name_ar) return res.status(400).json({ error: "رمز واسم المركز مطلوبان" });
    const cleanCode = String(code).trim().toUpperCase();
    db.prepare(`
      INSERT INTO travel_visa_engine_application_centers (code, name_ar, name_en, countries_served, website_url, booking_url, service_fee_notes, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(code) DO UPDATE SET
        name_ar = excluded.name_ar, name_en = excluded.name_en, countries_served = excluded.countries_served,
        website_url = excluded.website_url, booking_url = excluded.booking_url, service_fee_notes = excluded.service_fee_notes, active = 1
    `).run(cleanCode, name_ar, name_en || name_ar, countries_served || "", website_url || "", booking_url || "", service_fee_notes || "");
    res.json({ ok: true, message: "تم حفظ مركز التأشيرات بنجاح" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/appointments", (req: Request, res: Response) => {
  initVisaEngineSchema();
  try {
    const rows = db.prepare(`
      SELECT * FROM travel_visa_engine_appointments
      ORDER BY appointment_date ASC, appointment_time ASC, id DESC
    `).all();
    res.json(rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/appointments", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initVisaEngineSchema();
  try {
    const {
      id,
      visa_id,
      passenger_id,
      passenger_name,
      country_code,
      country_name_ar,
      center_name,
      appointment_date,
      appointment_time,
      reference_number,
      appointment_type,
      status,
      notes,
    } = req.body;
    if (!center_name || !appointment_date) {
      return res.status(400).json({ error: "اسم المركز وتاريخ الموعد حقلان مطلوبان" });
    }
    if (id) {
      db.prepare(`
        UPDATE travel_visa_engine_appointments SET
          visa_id = ?, passenger_id = ?, passenger_name = ?, country_code = ?, country_name_ar = ?,
          center_name = ?, appointment_date = ?, appointment_time = ?, reference_number = ?,
          appointment_type = ?, status = ?, notes = ?
        WHERE id = ?
      `).run(
        visa_id || null, passenger_id || null, passenger_name || "", country_code || "", country_name_ar || "",
        center_name, appointment_date, appointment_time || "09:00", reference_number || "",
        appointment_type || "biometrics", status || "scheduled", notes || "", Number(id)
      );
      res.json({ ok: true, id: Number(id), message: "تم تحديث الموعد بنجاح" });
    } else {
      const info = db.prepare(`
        INSERT INTO travel_visa_engine_appointments (
          visa_id, passenger_id, passenger_name, country_code, country_name_ar,
          center_name, appointment_date, appointment_time, reference_number,
          appointment_type, status, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        visa_id || null, passenger_id || null, passenger_name || "", country_code || "", country_name_ar || "",
        center_name, appointment_date, appointment_time || "09:00", reference_number || "",
        appointment_type || "biometrics", status || "scheduled", notes || "", user.name || "الموظف المسؤول"
      );
      res.json({ ok: true, id: info.lastInsertRowid, message: "تم تسجيل موعد البصمة / المقابلة بنجاح" });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/appointments/:id", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initVisaEngineSchema();
  try {
    db.prepare("DELETE FROM travel_visa_engine_appointments WHERE id = ?").run(Number(req.params.id));
    res.json({ ok: true, message: "تم حذف الموعد" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/status-history/:visaId", (req: Request, res: Response) => {
  initVisaEngineSchema();
  try {
    const history = db.prepare(`
      SELECT * FROM travel_visa_engine_status_history
      WHERE visa_id = ?
      ORDER BY id DESC
    `).all(Number(req.params.visaId));
    res.json(history);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
