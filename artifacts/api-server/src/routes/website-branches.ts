import { Router } from "express";
import { db } from "../lib/sqlite";
import { getAuthUser } from "./auth";
import { recordAuditLog } from "./audit";
import {
  assertRecordBranchAccess,
  buildBranchWhereClause,
  handleBranchAccessError,
  hasGranularPermission,
  requireGranularPermission,
  resolveReadableBranchFilter,
  resolveWritableBranchId,
} from "../lib/branch-access";
import {
  convertCurrency,
  getActiveCurrencies,
  normalizeCurrencyName,
  STANDARD_CURRENCIES_META,
} from "../lib/currency-converter";
import {
  canAccessAnyWebsiteAdmin,
  canUserAccessBranchWebsite,
  convertCatalogPriceToBranch,
  getPublicActiveWebsiteBranches,
  getUserBranchWebsiteCapabilities,
  isHqWebsiteAdmin,
  resolveBranchCatalogAndPricing,
  resolvePublicWebsiteBranch,
  SERVICE_CATEGORY_KEYS,
} from "../lib/website-branch-engine";

const router = Router();

function requireWebsiteStaff(req: any, res: any) {
  const user = getAuthUser(req);
  if (!user) {
    res.status(401).json({ error: "غير مصرح: يرجى تسجيل الدخول" });
    return null;
  }
  if (!canAccessAnyWebsiteAdmin(user)) {
    res.status(403).json({ error: "ليس لديك صلاحية الوصول لإدارة الموقع الإلكتروني" });
    return null;
  }
  return user;
}

function requireCentralHq(req: any, res: any) {
  const user = requireWebsiteStaff(req, res);
  if (!user) return null;
  if (!isHqWebsiteAdmin(user)) {
    res.status(403).json({ error: "هذا الإجراء مخصص للإدارة الرئيسية للموقع فقط" });
    return null;
  }
  return user;
}

function getBranchSafes(branchId: number) {
  try {
    return db
      .prepare("SELECT id, name, branch_id, currency, balance FROM safes WHERE COALESCE(branch_id, 1) = ? ORDER BY id ASC")
      .all(branchId);
  } catch {
    return [];
  }
}

function isValidCurrencyCode(code: string): boolean {
  const norm = normalizeCurrencyName(code);
  if (STANDARD_CURRENCIES_META[norm]) return true;
  try {
    const active = getActiveCurrencies();
    return active.some((c) => normalizeCurrencyName(c.symbol) === norm);
  } catch {
    return false;
  }
}

function getBranchStatsSummary(branchId: number) {
  const bookingStats = db
    .prepare(
      `SELECT
        COUNT(*) as total_bookings,
        SUM(CASE WHEN COALESCE(booking_status, 'pending_approval') IN ('pending_approval', 'pending', 'new', 'reviewing') THEN 1 ELSE 0 END) as pending_bookings,
        SUM(CASE WHEN booking_status = 'confirmed' THEN 1 ELSE 0 END) as confirmed_bookings,
        SUM(CASE WHEN booking_status IN ('rejected', 'cancelled') THEN 1 ELSE 0 END) as rejected_bookings,
        COALESCE(SUM(CASE WHEN booking_status = 'confirmed' THEN total_amount ELSE 0 END), 0) as confirmed_revenue,
        COALESCE(SUM(total_amount), 0) as total_pipeline_amount
      FROM website_online_bookings
      WHERE COALESCE(branch_id, 1) = ?`
    )
    .get(branchId) as any;

  const inquiryStats = db
    .prepare(
      `SELECT
        COUNT(*) as total_inquiries,
        SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) as new_inquiries,
        SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END) as replied_inquiries
      FROM website_inquiries
      WHERE COALESCE(branch_id, 1) = ?`
    )
    .get(branchId) as any;

  return {
    total_bookings: Number(bookingStats?.total_bookings || 0),
    pending_bookings: Number(bookingStats?.pending_bookings || 0),
    confirmed_bookings: Number(bookingStats?.confirmed_bookings || 0),
    rejected_bookings: Number(bookingStats?.rejected_bookings || 0),
    confirmed_revenue: Number(bookingStats?.confirmed_revenue || 0),
    total_pipeline_amount: Number(bookingStats?.total_pipeline_amount || 0),
    total_inquiries: Number(inquiryStats?.total_inquiries || 0),
    new_inquiries: Number(inquiryStats?.new_inquiries || 0),
    replied_inquiries: Number(inquiryStats?.replied_inquiries || 0),
  };
}

// ============================================================================
// 1. PUBLIC MULTI-BRANCH DISCOVERY
// ============================================================================

router.get("/public/website/branches", (req, res) => {
  try {
    const requested = (req.query.branch_id || req.query.branch) as string | undefined;
    const countryHint = req.query.country as string | undefined;
    const resolved = resolvePublicWebsiteBranch(db, requested, req.headers as Record<string, any>, countryHint);

    res.json({
      branches: resolved.branches,
      active_branch: resolved.branch,
      suggested_branch: resolved.suggestedBranch,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// 2. CENTRAL HQ WEBSITE MANAGEMENT ROUTES
// ============================================================================

router.get("/admin/website/central/branches", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;

  try {
    const rows = db
      .prepare(
        `SELECT b.*,
                wbc.phone as wbc_phone, wbc.secondary_phone as wbc_secondary_phone,
                wbc.whatsapp as wbc_whatsapp, wbc.team_notification_phone as wbc_team_phone,
                wbc.email as wbc_email, wbc.address as wbc_address, wbc.working_hours as wbc_working_hours,
                wbc.currency_code as wbc_currency_code, wbc.tax_rate as wbc_tax_rate, wbc.tax_enabled as wbc_tax_enabled,
                wbc.service_fee as wbc_service_fee, wbc.service_fee_type as wbc_service_fee_type,
                wbc.enabled_services_json,
                wbc.hero_title as wbc_hero_title, wbc.hero_subtitle as wbc_hero_subtitle,
                wbc.payment_card_enabled, wbc.payment_bank_enabled, wbc.payment_cash_enabled, wbc.payment_esaalat_enabled
         FROM branches b
         LEFT JOIN website_branch_configs wbc ON wbc.branch_id = b.id
         ORDER BY COALESCE(b.website_is_default, 0) DESC, COALESCE(b.website_sort_order, 0) ASC, b.id ASC`
      )
      .all() as any[];

    const enriched = rows.map((b) => {
      const stats = getBranchStatsSummary(Number(b.id));
      let enabledServices: Record<string, boolean> = {};
      try {
        enabledServices = b.enabled_services_json ? JSON.parse(b.enabled_services_json) : {};
      } catch {}
      return {
        ...b,
        website_enabled: Number(b.website_enabled ?? 1) === 1,
        website_is_default: Number(b.website_is_default ?? 0) === 1,
        allow_price_override: Number(b.allow_price_override ?? 1) === 1,
        allow_service_customization: Number(b.allow_service_customization ?? 1) === 1,
        allow_local_content: Number(b.allow_local_content ?? 1) === 1,
        allow_local_offers: Number(b.allow_local_offers ?? 1) === 1,
        content_approval_required: Number(b.content_approval_required ?? 0) === 1,
        currency_code: normalizeCurrencyName(b.wbc_currency_code || b.base_currency || "SAR"),
        tax_enabled: Number(b.wbc_tax_enabled ?? 0) === 1,
        tax_rate: Number(b.wbc_tax_rate ?? b.website_tax_rate ?? 0),
        service_fee: Number(b.wbc_service_fee ?? b.website_service_fee ?? 0),
        service_fee_type: b.wbc_service_fee_type || b.website_service_fee_type || "fixed",
        enabled_services: enabledServices,
        stats,
      };
    });

    res.json(enriched);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/admin/website/central/branches/:branchId/policy", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_identity", "ليس لديك صلاحية تعديل سياسات وهوية فروع الموقع الإلكتروني")) return;

  try {
    const branchId = Number(req.params.branchId);
    const existing = db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as any;
    if (!existing) {
      res.status(404).json({ error: "الفرع غير موجود" });
      return;
    }

    const body = req.body || {};
    const nextCurrency = body.currency_code || body.base_currency || existing.base_currency || "SAR";
    if (!isValidCurrencyCode(nextCurrency)) {
      res.status(400).json({ error: "رمز العملة المحدد غير مدعوم" });
      return;
    }
    const normCurr = normalizeCurrencyName(nextCurrency);

    const setDefault = body.website_is_default !== undefined ? (body.website_is_default ? 1 : 0) : Number(existing.website_is_default || 0);
    const websiteEnabled = body.website_enabled !== undefined ? (body.website_enabled ? 1 : 0) : Number(existing.website_enabled ?? 1);

    if (setDefault === 1 && (websiteEnabled === 0 || Number(existing.active) === 0)) {
      res.status(400).json({ error: "لا يمكن تعيين فرع غير مفعل كفرع افتراضي للموقع" });
      return;
    }

    db.transaction(() => {
      if (setDefault === 1) {
        db.prepare("UPDATE branches SET website_is_default = 0 WHERE id != ?").run(branchId);
      }

      db.prepare(
        `UPDATE branches SET
          country = COALESCE(?, country),
          country_code = COALESCE(?, country_code),
          country_flag = COALESCE(?, country_flag),
          city = COALESCE(?, city),
          timezone = COALESCE(?, timezone),
          working_hours = COALESCE(?, working_hours),
          whatsapp = COALESCE(?, whatsapp),
          branch_group = COALESCE(?, branch_group),
          base_currency = ?,
          website_enabled = ?,
          website_is_default = ?,
          website_sort_order = COALESCE(?, website_sort_order),
          allow_price_override = ?,
          allow_service_customization = ?,
          allow_local_content = ?,
          allow_local_offers = ?,
          content_approval_required = ?,
          website_tax_rate = ?,
          website_service_fee = ?,
          website_service_fee_type = COALESCE(?, website_service_fee_type)
         WHERE id = ?`
      ).run(
        body.country ?? null,
        body.country_code ?? null,
        body.country_flag ?? null,
        body.city ?? null,
        body.timezone ?? null,
        body.working_hours ?? null,
        body.whatsapp ?? null,
        body.branch_group ?? null,
        normCurr,
        websiteEnabled,
        setDefault,
        body.website_sort_order !== undefined ? Number(body.website_sort_order) : null,
        body.allow_price_override !== undefined ? (body.allow_price_override ? 1 : 0) : Number(existing.allow_price_override ?? 1),
        body.allow_service_customization !== undefined ? (body.allow_service_customization ? 1 : 0) : Number(existing.allow_service_customization ?? 1),
        body.allow_local_content !== undefined ? (body.allow_local_content ? 1 : 0) : Number(existing.allow_local_content ?? 1),
        body.allow_local_offers !== undefined ? (body.allow_local_offers ? 1 : 0) : Number(existing.allow_local_offers ?? 1),
        body.content_approval_required !== undefined ? (body.content_approval_required ? 1 : 0) : Number(existing.content_approval_required ?? 0),
        body.tax_rate !== undefined ? Number(body.tax_rate) : Number(existing.website_tax_rate || 0),
        body.service_fee !== undefined ? Number(body.service_fee) : Number(existing.website_service_fee || 0),
        body.service_fee_type ?? null,
        branchId
      );

      db.prepare(`INSERT OR IGNORE INTO website_branch_configs (branch_id) VALUES (?)`).run(branchId);

      const enabledSvcJson =
        body.enabled_services !== undefined
          ? JSON.stringify(body.enabled_services)
          : undefined;

      db.prepare(
        `UPDATE website_branch_configs SET
          currency_code = ?,
          tax_enabled = COALESCE(?, tax_enabled),
          tax_rate = COALESCE(?, tax_rate),
          service_fee = COALESCE(?, service_fee),
          service_fee_type = COALESCE(?, service_fee_type),
          working_hours = COALESCE(?, working_hours),
          whatsapp = COALESCE(?, whatsapp),
          enabled_services_json = COALESCE(?, enabled_services_json),
          updated_by = ?,
          updated_at = datetime('now', 'localtime')
         WHERE branch_id = ?`
      ).run(
        normCurr,
        body.tax_enabled !== undefined ? (body.tax_enabled ? 1 : 0) : null,
        body.tax_rate !== undefined ? Number(body.tax_rate) : null,
        body.service_fee !== undefined ? Number(body.service_fee) : null,
        body.service_fee_type ?? null,
        body.working_hours ?? null,
        body.whatsapp ?? null,
        enabledSvcJson ?? null,
        user.id,
        branchId
      );
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحديث سياسات الموقع للفرع: ${existing.name}`,
      actionType: "update",
      entityType: "website_branch_policy",
      entityId: branchId,
      branchId,
      module: "website",
      oldData: {
        website_enabled: existing.website_enabled,
        website_is_default: existing.website_is_default,
        allow_price_override: existing.allow_price_override,
        allow_service_customization: existing.allow_service_customization,
        allow_local_content: existing.allow_local_content,
        allow_local_offers: existing.allow_local_offers,
        content_approval_required: existing.content_approval_required,
      },
      newData: body,
      details: `تم تعديل سياسات الحوكمة والصلاحيات للفرع (${existing.name})`,
    });

    res.json({ success: true, branch_id: branchId });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Central Scoped Content CRUD & Approval Queue
router.get("/admin/website/central/contents", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;

  try {
    const { status, scope_type, branch_id } = req.query;
    let sql = `
      SELECT c.*, b.name as branch_name, b.code as branch_code, b.country_flag
      FROM website_contents c
      LEFT JOIN branches b ON b.id = c.branch_id
      WHERE 1=1
    `;
    const params: any[] = [];
    if (status && status !== "all") {
      sql += ` AND c.status = ?`;
      params.push(status);
    }
    if (scope_type && scope_type !== "all") {
      sql += ` AND c.scope_type = ?`;
      params.push(scope_type);
    }
    if (branch_id && branch_id !== "all") {
      sql += ` AND c.branch_id = ?`;
      params.push(Number(branch_id));
    }
    sql += ` ORDER BY CASE WHEN c.status = 'pending_review' THEN 0 ELSE 1 END, c.sort_order ASC, c.id DESC`;
    res.json(db.prepare(sql).all(...params));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/admin/website/central/contents", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_pages", "ليس لديك صلاحية إضافة أو تعديل صفحات ومحتوى الموقع")) return;

  try {
    const body = req.body || {};
    if (!body.title || !String(body.title).trim()) {
      res.status(400).json({ error: "عنوان المحتوى مطلوب" });
      return;
    }
    const scopeType = ["global", "branch_group", "branch"].includes(body.scope_type) ? body.scope_type : "global";
    const branchId = scopeType === "branch" && body.branch_id ? Number(body.branch_id) : null;
    const status = ["draft", "pending_review", "published", "archived"].includes(body.status) ? body.status : "published";

    const info = db
      .prepare(
        `INSERT INTO website_contents (
          content_type, scope_type, branch_id, branch_group, slug, title, subtitle, body,
          badge, image_url, link_url, locale, status, publish_at, unpublish_at,
          sort_order, is_locked_by_hq, is_mandatory, created_by, created_by_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        body.content_type || "announcement",
        scopeType,
        branchId,
        scopeType === "branch_group" ? (body.branch_group || "default") : null,
        body.slug || null,
        String(body.title).trim(),
        body.subtitle || "",
        body.body || "",
        body.badge || "",
        body.image_url || "",
        body.link_url || "",
        body.locale || "ar",
        status,
        body.publish_at || null,
        body.unpublish_at || null,
        Number(body.sort_order || 0),
        body.is_locked_by_hq ? 1 : 0,
        body.is_mandatory ? 1 : 0,
        user.id,
        user.name
      );

    const createdId = Number(info.lastInsertRowid);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إضافة محتوى مركزي للموقع: ${body.title}`,
      actionType: "create",
      entityType: "website_contents",
      entityId: createdId,
      branchId: branchId || 1,
      module: "website",
      newData: { scope_type: scopeType, branch_id: branchId, status, title: body.title },
    });

    res.status(201).json(db.prepare("SELECT * FROM website_contents WHERE id = ?").get(createdId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/admin/website/central/contents/:id", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_pages", "ليس لديك صلاحية تعديل صفحات ومحتوى الموقع")) return;

  try {
    const existing = db.prepare("SELECT * FROM website_contents WHERE id = ?").get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: "المحتوى غير موجود" });
      return;
    }
    const body = req.body || {};
    const scopeType = body.scope_type ?? existing.scope_type;
    const branchId = scopeType === "branch" ? Number(body.branch_id ?? existing.branch_id) : null;

    db.prepare(
      `UPDATE website_contents SET
        content_type = ?, scope_type = ?, branch_id = ?, branch_group = ?,
        slug = ?, title = ?, subtitle = ?, body = ?, badge = ?, image_url = ?, link_url = ?,
        status = ?, publish_at = ?, unpublish_at = ?, sort_order = ?,
        is_locked_by_hq = ?, is_mandatory = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      body.content_type ?? existing.content_type,
      scopeType,
      branchId,
      scopeType === "branch_group" ? (body.branch_group ?? existing.branch_group) : null,
      body.slug ?? existing.slug,
      body.title ?? existing.title,
      body.subtitle ?? existing.subtitle,
      body.body ?? existing.body,
      body.badge ?? existing.badge,
      body.image_url ?? existing.image_url,
      body.link_url ?? existing.link_url,
      body.status ?? existing.status,
      body.publish_at !== undefined ? body.publish_at || null : existing.publish_at,
      body.unpublish_at !== undefined ? body.unpublish_at || null : existing.unpublish_at,
      body.sort_order !== undefined ? Number(body.sort_order) : existing.sort_order,
      body.is_locked_by_hq !== undefined ? (body.is_locked_by_hq ? 1 : 0) : existing.is_locked_by_hq,
      body.is_mandatory !== undefined ? (body.is_mandatory ? 1 : 0) : existing.is_mandatory,
      req.params.id
    );

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تعديل محتوى الموقع: ${body.title || existing.title}`,
      actionType: "update",
      entityType: "website_contents",
      entityId: Number(req.params.id),
      branchId: branchId || 1,
      module: "website",
      oldData: existing,
      newData: body,
    });

    res.json(db.prepare("SELECT * FROM website_contents WHERE id = ?").get(req.params.id));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/admin/website/central/contents/:id", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_pages", "ليس لديك صلاحية حذف صفحات ومحتوى الموقع")) return;

  try {
    const existing = db.prepare("SELECT * FROM website_contents WHERE id = ?").get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: "المحتوى غير موجود" });
      return;
    }
    db.prepare("DELETE FROM website_contents WHERE id = ?").run(req.params.id);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `حذف محتوى من الموقع: ${existing.title}`,
      actionType: "delete",
      entityType: "website_contents",
      entityId: Number(req.params.id),
      branchId: existing.branch_id || 1,
      module: "website",
    });
    res.status(204).send();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/admin/website/central/contents/:id/review", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_pages", "ليس لديك صلاحية مراجعة ونشر محتوى الموقع")) return;

  try {
    const existing = db.prepare("SELECT * FROM website_contents WHERE id = ?").get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: "المحتوى غير موجود" });
      return;
    }

    const decision = String(req.body?.decision || "").toLowerCase();
    const notes = String(req.body?.review_notes || "").trim();
    const nextStatus = decision === "approve" || decision === "published" ? "published" : "rejected";

    db.prepare(
      `UPDATE website_contents SET
        status = ?, review_notes = ?, reviewed_by = ?, reviewed_by_name = ?,
        reviewed_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(nextStatus, notes || null, user.id, user.name, req.params.id);

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `${nextStatus === "published" ? "اعتماد ونشر" : "رفض"} محتوى فرع: ${existing.title}`,
      actionType: "approve",
      entityType: "website_contents",
      entityId: Number(req.params.id),
      branchId: existing.branch_id || 1,
      module: "website",
      details: notes || `القرار: ${nextStatus}`,
    });

    res.json(db.prepare("SELECT * FROM website_contents WHERE id = ?").get(req.params.id));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Central Service Governance Policies
router.get("/admin/website/central/service-policies", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;

  try {
    const policies = db.prepare("SELECT * FROM website_central_service_policies ORDER BY id DESC").all();
    const globalSettings = db.prepare("SELECT * FROM website_settings WHERE id = 1").get() as any;
    const defaultCatalog = resolveBranchCatalogAndPricing(db, globalSettings, null);
    res.json({ policies, catalog: defaultCatalog });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/admin/website/central/service-policies", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_pages", "ليس لديك صلاحية إدارة خدمات وسياسات الموقع")) return;

  try {
    const body = req.body || {};
    const source = String(body.service_source || "").trim();
    const refId = String(body.service_ref_id || "").trim();
    if (!source || !refId) {
      res.status(400).json({ error: "مصدر ومعرف الخدمة مطلوبان" });
      return;
    }

    const allowedBranchesJson = Array.isArray(body.allowed_branch_ids)
      ? JSON.stringify(body.allowed_branch_ids.map(Number).filter((n: number) => n > 0))
      : null;

    db.prepare(
      `INSERT INTO website_central_service_policies (
        service_source, service_ref_id, title, is_mandatory, allow_branch_override,
        scope_type, branch_group, allowed_branch_ids_json, base_price, base_currency, is_active, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(service_source, service_ref_id) DO UPDATE SET
        title = COALESCE(excluded.title, title),
        is_mandatory = excluded.is_mandatory,
        allow_branch_override = excluded.allow_branch_override,
        scope_type = excluded.scope_type,
        branch_group = excluded.branch_group,
        allowed_branch_ids_json = excluded.allowed_branch_ids_json,
        base_price = excluded.base_price,
        base_currency = excluded.base_currency,
        is_active = excluded.is_active,
        updated_by = excluded.updated_by,
        updated_at = datetime('now', 'localtime')`
    ).run(
      source,
      refId,
      body.title || null,
      body.is_mandatory ? 1 : 0,
      body.allow_branch_override !== false ? 1 : 0,
      body.scope_type || "global",
      body.branch_group || null,
      allowedBranchesJson,
      body.base_price !== undefined && body.base_price !== "" && body.base_price !== null ? Number(body.base_price) : null,
      normalizeCurrencyName(body.base_currency || "SAR"),
      body.is_active !== false ? 1 : 0,
      user.id
    );

    if (source === "custom_service" && /^\d+$/.test(refId)) {
      db.prepare(
        "UPDATE website_custom_services SET is_mandatory = ?, allow_branch_override = ? WHERE id = ?"
      ).run(body.is_mandatory ? 1 : 0, body.allow_branch_override !== false ? 1 : 0, Number(refId));
    }

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحديث السياسة المركزية للخدمة: ${body.title || `${source}:${refId}`}`,
      actionType: "update",
      entityType: "website_central_service_policies",
      branchId: 1,
      module: "website",
      newData: body,
    });

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Central Branch Website Manager Granular Permissions Matrix
router.get("/admin/website/central/branch-permissions", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;

  try {
    const users = db
      .prepare(
        `SELECT u.id, u.username, u.name, u.role, u.active, u.branch_id, u.default_branch_id, u.managed_branch_ids, u.allowed_modules,
                b.name as branch_name
         FROM users u
         LEFT JOIN branches b ON b.id = COALESCE(u.branch_id, u.default_branch_id, 1)
         WHERE LOWER(TRIM(u.role)) != 'developer' AND COALESCE(u.active, 1) = 1
         ORDER BY u.id ASC`
      )
      .all() as any[];

    const branches = db.prepare("SELECT id, code, name, country, country_flag FROM branches ORDER BY id ASC").all();
    const perms = db.prepare("SELECT * FROM website_branch_user_permissions").all();

    res.json({ users, branches, permissions: perms });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/admin/website/central/branch-permissions", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_identity", "ليس لديك صلاحية تعديل مصفوفة صلاحيات إدارة موقع الفروع")) return;

  try {
    const body = req.body || {};
    const targetUserId = Number(body.user_id);
    const targetBranchId = Number(body.branch_id);
    if (!targetUserId || !targetBranchId) {
      res.status(400).json({ error: "معرف المستخدم والفرع مطلوبان" });
      return;
    }

    db.prepare(
      `INSERT INTO website_branch_user_permissions (
        user_id, branch_id, can_manage_offers, can_manage_prices, can_manage_services,
        can_manage_content, can_manage_bookings, can_manage_inquiries, can_manage_payments, can_transfer_bookings, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, branch_id) DO UPDATE SET
        can_manage_offers = excluded.can_manage_offers,
        can_manage_prices = excluded.can_manage_prices,
        can_manage_services = excluded.can_manage_services,
        can_manage_content = excluded.can_manage_content,
        can_manage_bookings = excluded.can_manage_bookings,
        can_manage_inquiries = excluded.can_manage_inquiries,
        can_manage_payments = excluded.can_manage_payments,
        can_transfer_bookings = excluded.can_transfer_bookings,
        updated_by = excluded.updated_by,
        updated_at = datetime('now', 'localtime')`
    ).run(
      targetUserId,
      targetBranchId,
      body.can_manage_offers !== false ? 1 : 0,
      body.can_manage_prices !== false ? 1 : 0,
      body.can_manage_services !== false ? 1 : 0,
      body.can_manage_content !== false ? 1 : 0,
      body.can_manage_bookings !== false ? 1 : 0,
      body.can_manage_inquiries !== false ? 1 : 0,
      body.can_manage_payments !== false ? 1 : 0,
      body.can_transfer_bookings ? 1 : 0,
      user.id
    );

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحديث صلاحيات إدارة موقع الفرع للمستخدم #${targetUserId}`,
      actionType: "security",
      entityType: "website_branch_user_permissions",
      entityId: targetUserId,
      branchId: targetBranchId,
      module: "website",
      newData: body,
    });

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Inter-Branch Transfer for Bookings & Inquiries (HQ Only with Mandatory Reason)
router.post("/admin/website/bookings/:id/transfer-branch", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_promos", "ليس لديك صلاحية تحويل طلبات وحجوزات الموقع بين الفروع")) return;

  try {
    const booking = db.prepare("SELECT * FROM website_online_bookings WHERE id = ?").get(req.params.id) as any;
    if (!booking) {
      res.status(404).json({ error: "الحجز غير موجود" });
      return;
    }

    const toBranchId = Number(req.body?.to_branch_id);
    const reason = String(req.body?.reason || "").trim();
    if (!toBranchId || !Number.isInteger(toBranchId)) {
      res.status(400).json({ error: "يرجى اختيار الفرع المستهدف للتحويل" });
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({ error: "يجب إدخال سبب واضح لتحويل الحجز بين الفروع" });
      return;
    }
    const fromBranchId = Number(booking.branch_id || 1);
    if (toBranchId === fromBranchId) {
      res.status(400).json({ error: "الحجز مسجل بالفعل على نفس الفرع" });
      return;
    }
    if (booking.booking_status === "confirmed" || booking.invoice_id) {
      res.status(409).json({
        error: "لا يمكن نقل حجز مؤكد له فاتورة أو قيد محاسبي مرحّل حفاظاً على سلامة القيود المالية للفرع",
      });
      return;
    }

    const fromBranch = db.prepare("SELECT id, name, code FROM branches WHERE id = ?").get(fromBranchId) as any;
    const toBranch = db.prepare("SELECT id, name, code, active FROM branches WHERE id = ?").get(toBranchId) as any;
    if (!toBranch || Number(toBranch.active) === 0) {
      res.status(400).json({ error: "الفرع المستهدف غير موجود أو معطل" });
      return;
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE website_online_bookings SET
          branch_id = ?,
          branch_name_snapshot = ?,
          branch_code_snapshot = ?,
          transferred_from_branch_id = ?,
          transfer_reason = ?,
          transferred_by = ?,
          transferred_by_name = ?,
          transferred_at = datetime('now', 'localtime'),
          updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        toBranch.id,
        toBranch.name,
        toBranch.code,
        fromBranchId,
        reason,
        user.id,
        user.name,
        booking.id
      );

      db.prepare(
        `INSERT INTO website_transaction_transfers (
          entity_type, entity_id, entity_ref, from_branch_id, to_branch_id,
          from_branch_name, to_branch_name, reason, transferred_by, transferred_by_name
        ) VALUES ('booking', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        booking.id,
        booking.booking_ref,
        fromBranchId,
        toBranch.id,
        fromBranch?.name || booking.branch_name_snapshot || `فرع #${fromBranchId}`,
        toBranch.name,
        reason,
        user.id,
        user.name
      );

      try {
        db.prepare(
          `INSERT INTO system_notifications (
            category, title, message, target_screen, target_tab, reference_id, branch_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          "website_booking",
          `تحويل حجز وارد: ${booking.booking_ref}`,
          `تم تحويل الحجز (${booking.booking_ref}) إلى فرع ${toBranch.name}. السبب: ${reason}`,
          "/branch-website",
          "bookings",
          booking.booking_ref,
          toBranch.id
        );
      } catch {}
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحويل الحجز ${booking.booking_ref} من فرع (${fromBranch?.name || fromBranchId}) إلى فرع (${toBranch.name})`,
      actionType: "transfer",
      entityType: "website_online_bookings",
      entityId: booking.id,
      branchId: toBranch.id,
      module: "website",
      oldData: { branch_id: fromBranchId },
      newData: { branch_id: toBranch.id, reason },
      details: reason,
    });

    res.json({
      success: true,
      booking: db.prepare("SELECT * FROM website_online_bookings WHERE id = ?").get(booking.id),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/admin/website/inquiries/:id/transfer-branch", (req, res) => {
  const user = requireCentralHq(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_promos", "ليس لديك صلاحية تحويل استفسارات الموقع بين الفروع")) return;

  try {
    const inquiry = db.prepare("SELECT * FROM website_inquiries WHERE id = ?").get(req.params.id) as any;
    if (!inquiry) {
      res.status(404).json({ error: "الاستفسار غير موجود" });
      return;
    }

    const toBranchId = Number(req.body?.to_branch_id);
    const reason = String(req.body?.reason || "").trim();
    if (!toBranchId || !Number.isInteger(toBranchId)) {
      res.status(400).json({ error: "يرجى اختيار الفرع المستهدف للتحويل" });
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({ error: "يجب إدخال سبب واضح للتحويل" });
      return;
    }
    const fromBranchId = Number(inquiry.branch_id || 1);
    if (toBranchId === fromBranchId) {
      res.status(400).json({ error: "الطلب مسجل بالفعل على نفس الفرع" });
      return;
    }

    const fromBranch = db.prepare("SELECT id, name FROM branches WHERE id = ?").get(fromBranchId) as any;
    const toBranch = db.prepare("SELECT id, name, code, active FROM branches WHERE id = ?").get(toBranchId) as any;
    if (!toBranch || Number(toBranch.active) === 0) {
      res.status(400).json({ error: "الفرع المستهدف غير موجود أو معطل" });
      return;
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE website_inquiries SET
          branch_id = ?, branch_name_snapshot = ?, branch_code_snapshot = ?,
          transferred_from_branch_id = ?, transfer_reason = ?, transferred_by = ?,
          transferred_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(toBranch.id, toBranch.name, toBranch.code, fromBranchId, reason, user.id, inquiry.id);

      db.prepare(
        `INSERT INTO website_transaction_transfers (
          entity_type, entity_id, entity_ref, from_branch_id, to_branch_id,
          from_branch_name, to_branch_name, reason, transferred_by, transferred_by_name
        ) VALUES ('inquiry', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        inquiry.id,
        `INQ-${inquiry.id}`,
        fromBranchId,
        toBranch.id,
        fromBranch?.name || inquiry.branch_name_snapshot || `فرع #${fromBranchId}`,
        toBranch.name,
        reason,
        user.id,
        user.name
      );
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحويل الاستفسار #${inquiry.id} إلى فرع (${toBranch.name})`,
      actionType: "transfer",
      entityType: "website_inquiries",
      entityId: inquiry.id,
      branchId: toBranch.id,
      module: "website",
      details: reason,
    });

    res.json({ success: true, inquiry: db.prepare("SELECT * FROM website_inquiries WHERE id = ?").get(inquiry.id) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Consolidated Cross-Branch Analytics & Audit Logs
router.get("/admin/website/reports/summary", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;

  try {
    const allowedBranches = resolveReadableBranchFilter(user, req.query.branch_id);
    const { date_from, date_to, service_type } = req.query;

    let bSql = `
      SELECT ob.*, COALESCE(b.name, ob.branch_name_snapshot, 'الفرع الرئيسي') as current_branch_name,
             b.country_flag, b.country, COALESCE(ob.currency_code, ob.currency, b.base_currency, 'SAR') as eff_currency
      FROM website_online_bookings ob
      LEFT JOIN branches b ON b.id = COALESCE(ob.branch_id, 1)
      WHERE 1=1
    `;
    const bParams: any[] = [];
    const bf = buildBranchWhereClause("ob.branch_id", allowedBranches);
    bSql += bf.sql;
    bParams.push(...bf.params);
    if (date_from) {
      bSql += ` AND ob.created_at >= ?`;
      bParams.push(`${date_from} 00:00:00`);
    }
    if (date_to) {
      bSql += ` AND ob.created_at <= ?`;
      bParams.push(`${date_to} 23:59:59`);
    }
    if (service_type && service_type !== "all") {
      bSql += ` AND ob.service_type = ?`;
      bParams.push(service_type);
    }

    const bookings = db.prepare(bSql).all(...bParams) as any[];

    let iSql = `
      SELECT wi.*, COALESCE(b.name, wi.branch_name_snapshot, 'الفرع الرئيسي') as current_branch_name
      FROM website_inquiries wi
      LEFT JOIN branches b ON b.id = COALESCE(wi.branch_id, 1)
      WHERE 1=1
    `;
    const iParams: any[] = [];
    const ibf = buildBranchWhereClause("wi.branch_id", allowedBranches);
    iSql += ibf.sql;
    iParams.push(...ibf.params);
    if (date_from) {
      iSql += ` AND wi.created_at >= ?`;
      iParams.push(`${date_from} 00:00:00`);
    }
    if (date_to) {
      iSql += ` AND wi.created_at <= ?`;
      iParams.push(`${date_to} 23:59:59`);
    }
    const inquiries = db.prepare(iSql).all(...iParams) as any[];

    const branchMap = new Map<number, any>();
    const serviceMap = new Map<string, any>();

    // Seed all relevant branches so inactive/zero branches still show in comparison report
    let allBranchSql = "SELECT id, code, name, country, country_flag, base_currency, website_enabled, active FROM branches WHERE 1=1";
    const abParams: any[] = [];
    const abf = buildBranchWhereClause("id", allowedBranches);
    allBranchSql += abf.sql;
    abParams.push(...abf.params);
    const allBranches = db.prepare(allBranchSql).all(...abParams) as any[];

    for (const br of allBranches) {
      branchMap.set(Number(br.id), {
        branch_id: Number(br.id),
        branch_code: br.code,
        branch_name: br.name,
        country: br.country,
        country_flag: br.country_flag,
        currency_code: normalizeCurrencyName(br.base_currency || "SAR"),
        website_enabled: Number(br.website_enabled ?? 1) === 1,
        active: Number(br.active ?? 1) === 1,
        total_bookings: 0,
        pending_bookings: 0,
        confirmed_bookings: 0,
        rejected_bookings: 0,
        total_sales_local: 0,
        confirmed_sales_local: 0,
        total_sales_sar: 0,
        confirmed_sales_sar: 0,
        total_inquiries: 0,
        replied_inquiries: 0,
      });
    }

    let totalSarAll = 0;
    let totalSarConfirmed = 0;
    let pendingCount = 0;
    let confirmedCount = 0;
    let rejectedCount = 0;

    for (const bk of bookings) {
      const bid = Number(bk.branch_id || 1);
      if (!branchMap.has(bid)) {
        branchMap.set(bid, {
          branch_id: bid,
          branch_code: bk.branch_code_snapshot || `BR-${bid}`,
          branch_name: bk.current_branch_name || bk.branch_name_snapshot || `فرع #${bid}`,
          country_flag: bk.country_flag || "🌐",
          currency_code: normalizeCurrencyName(bk.eff_currency),
          website_enabled: true,
          active: true,
          total_bookings: 0,
          pending_bookings: 0,
          confirmed_bookings: 0,
          rejected_bookings: 0,
          total_sales_local: 0,
          confirmed_sales_local: 0,
          total_sales_sar: 0,
          confirmed_sales_sar: 0,
          total_inquiries: 0,
          replied_inquiries: 0,
        });
      }
      const entry = branchMap.get(bid);
      const amt = Number(bk.total_amount || 0);
      const curr = normalizeCurrencyName(bk.eff_currency);
      const amtSar = curr === "SAR" ? amt : convertCurrency(amt, curr, "SAR");

      entry.total_bookings += 1;
      entry.total_sales_local += amt;
      entry.total_sales_sar += amtSar;
      totalSarAll += amtSar;

      const bStatus = bk.booking_status || bk.status || "pending_approval";
      if (bStatus === "confirmed") {
        entry.confirmed_bookings += 1;
        entry.confirmed_sales_local += amt;
        entry.confirmed_sales_sar += amtSar;
        totalSarConfirmed += amtSar;
        confirmedCount += 1;
      } else if (bStatus === "rejected" || bStatus === "cancelled") {
        entry.rejected_bookings += 1;
        rejectedCount += 1;
      } else {
        entry.pending_bookings += 1;
        pendingCount += 1;
      }

      const svcType = bk.service_type || "general";
      if (!serviceMap.has(svcType)) {
        serviceMap.set(svcType, { service_type: svcType, count: 0, revenue_sar: 0 });
      }
      const sEntry = serviceMap.get(svcType);
      sEntry.count += 1;
      sEntry.revenue_sar += amtSar;
    }

    for (const inq of inquiries) {
      const bid = Number(inq.branch_id || 1);
      const entry = branchMap.get(bid);
      if (entry) {
        entry.total_inquiries += 1;
        if (inq.status === "replied") entry.replied_inquiries += 1;
      }
    }

    res.json({
      totals: {
        total_bookings: bookings.length,
        pending_bookings: pendingCount,
        confirmed_bookings: confirmedCount,
        rejected_bookings: rejectedCount,
        total_inquiries: inquiries.length,
        total_sales_sar: Math.round(totalSarAll * 100) / 100,
        confirmed_sales_sar: Math.round(totalSarConfirmed * 100) / 100,
      },
      by_branch: Array.from(branchMap.values()).map((r) => ({
        ...r,
        total_sales_local: Math.round(r.total_sales_local * 100) / 100,
        confirmed_sales_local: Math.round(r.confirmed_sales_local * 100) / 100,
        total_sales_sar: Math.round(r.total_sales_sar * 100) / 100,
        confirmed_sales_sar: Math.round(r.confirmed_sales_sar * 100) / 100,
      })),
      by_service: Array.from(serviceMap.values()).map((s) => ({
        ...s,
        revenue_sar: Math.round(s.revenue_sar * 100) / 100,
      })),
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.get("/admin/website/audit-logs", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;

  try {
    const allowedBranches = resolveReadableBranchFilter(user, req.query.branch_id);
    const { action_type, search, limit } = req.query;

    let sql = `
      SELECT a.*, b.name as branch_name, b.code as branch_code
      FROM audit_logs a
      LEFT JOIN branches b ON b.id = COALESCE(a.branch_id, 1)
      WHERE (COALESCE(a.module, '') = 'website' OR COALESCE(a.entity_type, '') LIKE 'website%' OR a.action LIKE 'WEBSITE_%')
    `;
    const params: any[] = [];
    const bf = buildBranchWhereClause("a.branch_id", allowedBranches);
    sql += bf.sql;
    params.push(...bf.params);

    if (action_type && action_type !== "all") {
      sql += ` AND a.action_type = ?`;
      params.push(action_type);
    }
    if (search) {
      const s = `%${search}%`;
      sql += ` AND (a.action LIKE ? OR a.details LIKE ? OR a.user_name LIKE ?)`;
      params.push(s, s, s);
    }
    sql += ` ORDER BY a.id DESC LIMIT ${Math.min(Number(limit || 150), 400)}`;
    res.json(db.prepare(sql).all(...params));
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// ============================================================================
// 3. BRANCH-SCOPED INDEPENDENT WEBSITE MANAGEMENT WORKSPACE
// ============================================================================

function resolveTargetBranchForRequest(req: any, user: any): number {
  const reqBranchId = req.query?.branch_id ?? req.body?.branch_id;
  if (reqBranchId !== undefined && reqBranchId !== null && String(reqBranchId).trim() !== "") {
    return resolveWritableBranchId(db, user, reqBranchId);
  }
  return resolveWritableBranchId(db, user, undefined);
}

router.get("/admin/website/branch/context", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;

  try {
    const allowedBranches = resolveReadableBranchFilter(user, req.query.branch_id);
    let bSql = "SELECT * FROM branches WHERE 1=1";
    const bParams: any[] = [];
    const bf = buildBranchWhereClause("id", allowedBranches);
    bSql += bf.sql;
    bParams.push(...bf.params);
    bSql += " ORDER BY COALESCE(website_is_default, 0) DESC, id ASC";
    const authorizedBranches = db.prepare(bSql).all(...bParams) as any[];

    let activeBranchRow: any = null;
    if (req.query.branch_id) {
      const targetId = Number(req.query.branch_id);
      if (!canUserAccessBranchWebsite(user, targetId)) {
        res.status(403).json({ error: "غير مصرح بالوصول إلى بيانات موقع فرع آخر" });
        return;
      }
      activeBranchRow = authorizedBranches.find((b) => Number(b.id) === targetId) || null;
    } else {
      const primaryId = Number(user.branch_id || user.default_branch_id || 1);
      activeBranchRow =
        authorizedBranches.find((b) => Number(b.id) === primaryId) ||
        authorizedBranches[0] ||
        null;
    }

    if (!activeBranchRow) {
      res.status(404).json({ error: "لم يتم العثور على فرع مصرح لإدارته" });
      return;
    }

    const activeBranchId = Number(activeBranchRow.id);
    db.prepare("INSERT OR IGNORE INTO website_branch_configs (branch_id) VALUES (?)").run(activeBranchId);
    const branchConfig = db.prepare("SELECT * FROM website_branch_configs WHERE branch_id = ?").get(activeBranchId) as any;

    const capabilities = getUserBranchWebsiteCapabilities(db, user, activeBranchId);
    const publicMerged = getPublicActiveWebsiteBranches(db).find((b) => b.id === activeBranchId);

    res.json({
      is_hq_admin: isHqWebsiteAdmin(user),
      branches: authorizedBranches,
      active_branch: {
        ...activeBranchRow,
        merged: publicMerged || null,
      },
      branch_config: branchConfig,
      policies: {
        website_enabled: Number(activeBranchRow.website_enabled ?? 1) === 1,
        website_is_default: Number(activeBranchRow.website_is_default ?? 0) === 1,
        allow_price_override: Number(activeBranchRow.allow_price_override ?? 1) === 1,
        allow_service_customization: Number(activeBranchRow.allow_service_customization ?? 1) === 1,
        allow_local_content: Number(activeBranchRow.allow_local_content ?? 1) === 1,
        allow_local_offers: Number(activeBranchRow.allow_local_offers ?? 1) === 1,
        content_approval_required: Number(activeBranchRow.content_approval_required ?? 0) === 1,
      },
      capabilities,
      currencies: getActiveCurrencies(),
      safes: getBranchSafes(activeBranchId),
      stats: getBranchStatsSummary(activeBranchId),
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.put("/admin/website/branch/config", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const caps = getUserBranchWebsiteCapabilities(db, user, branchId);
    const body = req.body || {};

    db.prepare("INSERT OR IGNORE INTO website_branch_configs (branch_id) VALUES (?)").run(branchId);
    const existingCfg = db.prepare("SELECT * FROM website_branch_configs WHERE branch_id = ?").get(branchId) as any;
    const branchRow = db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as any;

    const wantsPriceChange =
      body.currency_code !== undefined ||
      body.tax_enabled !== undefined ||
      body.tax_rate !== undefined ||
      body.service_fee !== undefined ||
      body.service_fee_type !== undefined ||
      body.flight_markup_val !== undefined ||
      body.hotel_markup_val !== undefined ||
      body.package_markup_val !== undefined;

    if (wantsPriceChange && !caps.can_manage_prices) {
      res.status(403).json({ error: "غير مصرح بتعديل الأسعار أو الضرائب أو العملة لهذا الفرع وفق سياسة الإدارة الرئيسية" });
      return;
    }

    if (body.enabled_services !== undefined && !caps.can_manage_services) {
      res.status(403).json({ error: "غير مصرح بتعديل الخدمات المفعلة لهذا الفرع وفق سياسة الإدارة الرئيسية" });
      return;
    }

    const wantsContentChange =
      body.site_subtitle !== undefined ||
      body.tagline !== undefined ||
      body.hero_title !== undefined ||
      body.hero_subtitle !== undefined ||
      body.hero_image_url !== undefined;

    if (wantsContentChange && !caps.can_manage_content) {
      res.status(403).json({ error: "تعديل النصوص التسويقية والمحتوى المحلي مقيد من الإدارة الرئيسية لهذا الفرع" });
      return;
    }

    const wantsPromoChange =
      body.promo_code !== undefined ||
      body.promo_discount_percent !== undefined;

    if (wantsPromoChange && !caps.can_manage_offers) {
      res.status(403).json({ error: "تعديل أكواد العروض المحلية مقيد من الإدارة الرئيسية لهذا الفرع" });
      return;
    }

    if ((wantsPriceChange || wantsPromoChange) && !hasGranularPermission(user, "perm_website_promos")) {
      res.status(403).json({ error: "ليس لديك صلاحية إدارة عروض وتسعير الموقع الإلكتروني" });
      return;
    }
    if ((body.enabled_services !== undefined || wantsContentChange) && !hasGranularPermission(user, "perm_website_pages")) {
      res.status(403).json({ error: "ليس لديك صلاحية تعديل صفحات وخدمات الموقع الإلكتروني" });
      return;
    }
    if (
      !wantsPriceChange &&
      !wantsPromoChange &&
      body.enabled_services === undefined &&
      !wantsContentChange &&
      !hasGranularPermission(user, "perm_website_identity")
    ) {
      res.status(403).json({ error: "ليس لديك صلاحية تعديل هوية وبيانات الموقع الإلكتروني" });
      return;
    }

    let nextCurr = existingCfg.currency_code || branchRow.base_currency || "SAR";
    if (body.currency_code !== undefined && String(body.currency_code).trim()) {
      if (!isValidCurrencyCode(body.currency_code)) {
        res.status(400).json({ error: "رمز العملة المحدد غير مدعوم" });
        return;
      }
      nextCurr = normalizeCurrencyName(body.currency_code);
    }

    const nextEnabledServicesJson =
      body.enabled_services !== undefined
        ? JSON.stringify(body.enabled_services)
        : existingCfg.enabled_services_json || "{}";

    db.transaction(() => {
      db.prepare(
        `UPDATE website_branch_configs SET
          site_subtitle = ?, tagline = ?, phone = ?, secondary_phone = ?, whatsapp = ?,
          team_notification_phone = ?, email = ?, address = ?, working_hours = ?,
          hero_title = ?, hero_subtitle = ?, hero_image_url = ?,
          currency_code = ?, tax_enabled = ?, tax_rate = ?, service_fee = ?, service_fee_type = ?,
          flight_markup_val = ?, hotel_markup_val = ?, package_markup_val = ?,
          promo_code = ?, promo_discount_percent = ?, enabled_services_json = ?,
          updated_by = ?, updated_at = datetime('now', 'localtime')
         WHERE branch_id = ?`
      ).run(
        body.site_subtitle !== undefined ? body.site_subtitle : existingCfg.site_subtitle,
        body.tagline !== undefined ? body.tagline : existingCfg.tagline,
        body.phone !== undefined ? body.phone : existingCfg.phone,
        body.secondary_phone !== undefined ? body.secondary_phone : existingCfg.secondary_phone,
        body.whatsapp !== undefined ? body.whatsapp : existingCfg.whatsapp,
        body.team_notification_phone !== undefined ? body.team_notification_phone : existingCfg.team_notification_phone,
        body.email !== undefined ? body.email : existingCfg.email,
        body.address !== undefined ? body.address : existingCfg.address,
        body.working_hours !== undefined ? body.working_hours : existingCfg.working_hours,
        body.hero_title !== undefined ? body.hero_title : existingCfg.hero_title,
        body.hero_subtitle !== undefined ? body.hero_subtitle : existingCfg.hero_subtitle,
        body.hero_image_url !== undefined ? body.hero_image_url : existingCfg.hero_image_url,
        nextCurr,
        body.tax_enabled !== undefined ? (body.tax_enabled ? 1 : 0) : existingCfg.tax_enabled,
        body.tax_rate !== undefined ? Number(body.tax_rate) : existingCfg.tax_rate,
        body.service_fee !== undefined ? Number(body.service_fee) : existingCfg.service_fee,
        body.service_fee_type !== undefined ? body.service_fee_type : existingCfg.service_fee_type,
        body.flight_markup_val !== undefined ? (body.flight_markup_val === null || body.flight_markup_val === "" ? null : Number(body.flight_markup_val)) : existingCfg.flight_markup_val,
        body.hotel_markup_val !== undefined ? (body.hotel_markup_val === null || body.hotel_markup_val === "" ? null : Number(body.hotel_markup_val)) : existingCfg.hotel_markup_val,
        body.package_markup_val !== undefined ? (body.package_markup_val === null || body.package_markup_val === "" ? null : Number(body.package_markup_val)) : existingCfg.package_markup_val,
        body.promo_code !== undefined ? body.promo_code : existingCfg.promo_code,
        body.promo_discount_percent !== undefined ? Number(body.promo_discount_percent) : existingCfg.promo_discount_percent,
        nextEnabledServicesJson,
        user.id,
        branchId
      );

      db.prepare(
        `UPDATE branches SET
          phone = COALESCE(NULLIF(TRIM(?), ''), phone),
          whatsapp = COALESCE(NULLIF(TRIM(?), ''), whatsapp),
          working_hours = COALESCE(NULLIF(TRIM(?), ''), working_hours),
          base_currency = ?
         WHERE id = ?`
      ).run(
        body.phone ?? "",
        body.whatsapp ?? "",
        body.working_hours ?? "",
        nextCurr,
        branchId
      );
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحديث إعدادات موقع الفرع (${branchRow?.name || branchId})`,
      actionType: "update",
      entityType: "website_branch_configs",
      entityId: branchId,
      branchId,
      module: "website",
      oldData: existingCfg,
      newData: body,
    });

    res.json({
      success: true,
      branch_config: db.prepare("SELECT * FROM website_branch_configs WHERE branch_id = ?").get(branchId),
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.get("/admin/website/branch/services", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const branchMeta = getPublicActiveWebsiteBranches(db).find((b) => b.id === branchId) ||
      (() => {
        const bRow = db.prepare("SELECT * FROM branches WHERE id = ?").get(branchId) as any;
        return {
          ...bRow,
          currency_code: normalizeCurrencyName(bRow?.base_currency || "SAR"),
          allow_price_override: Number(bRow?.allow_price_override ?? 1) === 1,
          allow_service_customization: Number(bRow?.allow_service_customization ?? 1) === 1,
        };
      })();

    const globalSettings = db.prepare("SELECT * FROM website_settings WHERE id = 1").get() as any;
    const baseCurrency = normalizeCurrencyName(globalSettings?.currency || "SAR");

    const ovRows = db
      .prepare("SELECT * FROM website_branch_service_overrides WHERE branch_id = ?")
      .all(branchId) as any[];
    const ovMap = new Map(ovRows.map((r) => [`${r.service_source}:${r.service_ref_id}`, r]));

    const pRows = db.prepare("SELECT * FROM website_central_service_policies").all() as any[];
    const pMap = new Map(pRows.map((p) => [`${p.service_source}:${p.service_ref_id}`, p]));

    const items: any[] = [];
    const appendItem = (source: string, refId: string | number, category: string, title: string, basePrice: number, baseCurr?: string, itemExtra?: any) => {
      const key = `${source}:${refId}`;
      const ov = ovMap.get(key);
      const policy = pMap.get(key);
      const isMandatory = Number(policy?.is_mandatory ?? itemExtra?.is_mandatory ?? 0) === 1;
      const policyAllowOverride = Number(policy?.allow_branch_override ?? itemExtra?.allow_branch_override ?? 1) === 1;
      const effectiveBaseCurr = normalizeCurrencyName(baseCurr || policy?.base_currency || baseCurrency);
      const pricing = convertCatalogPriceToBranch({
        baseAmount: Number(policy?.base_price ?? basePrice ?? 0),
        baseCurrency: effectiveBaseCurr,
        branchCurrency: branchMeta.currency_code,
        allowPriceOverride: Boolean(branchMeta.allow_price_override),
        policyAllowOverride,
        override: ov,
        branchTaxRate: branchMeta.tax_rate || 0,
        branchTaxEnabled: Boolean(branchMeta.tax_enabled),
        branchServiceFee: branchMeta.service_fee || 0,
        branchServiceFeeType: branchMeta.service_fee_type || "fixed",
      });

      items.push({
        service_source: source,
        service_ref_id: String(refId),
        category,
        title: ov?.custom_title || title,
        original_title: title,
        scope_type: itemExtra?.scope_type || policy?.scope_type || "global",
        branch_id: itemExtra?.branch_id || null,
        is_mandatory: isMandatory,
        allow_branch_override: policyAllowOverride && Boolean(branchMeta.allow_price_override),
        is_enabled: isMandatory ? true : ov ? Number(ov.is_enabled) !== 0 : true,
        override: ov || null,
        pricing,
      });
    };

    let customSvcs: any[] = [];
    try {
      customSvcs = db.prepare("SELECT * FROM website_custom_services WHERE is_active = 1 ORDER BY sort_order ASC, id DESC").all() as any[];
    } catch {}
    for (const s of customSvcs) {
      if (s.scope_type === "branch" && Number(s.branch_id) !== branchId) continue;
      appendItem("custom_service", s.id, s.category || "packages", s.title, Number(s.price || 0), s.currency_code, s);
    }

    let hotels: any[] = [];
    try {
      hotels = db.prepare("SELECT id, hotel_name, city, avg_room_rate FROM travel_hotels_db WHERE status = 'active' LIMIT 20").all() as any[];
    } catch {}
    for (const h of hotels) {
      appendItem("hotel", h.id, "hotel", `${h.hotel_name} (${h.city || ""})`, Number(h.avg_room_rate || 450));
    }

    let packages: any[] = [];
    try {
      packages = db.prepare("SELECT id, package_name, destination_city, price_per_person FROM travel_packages WHERE status = 'active' LIMIT 20").all() as any[];
    } catch {}
    for (const p of packages) {
      appendItem("package", p.id, "packages", p.package_name, Number(p.price_per_person || 0));
    }

    let visas: any[] = [];
    try {
      visas = db.prepare("SELECT id, country, visa_type, service_fee FROM travel_visa_rules WHERE active = 1 LIMIT 20").all() as any[];
    } catch {}
    for (const v of visas) {
      appendItem("visa", v.id, "visas", `تأشيرة ${v.country} (${v.visa_type || "سياحية"})`, Number(v.service_fee || 350));
    }

    let flights: any[] = [];
    try {
      flights = db.prepare("SELECT id, flight_no, airline_name, origin, destination, total_fare FROM travel_ndc_offers WHERE status = 'available' LIMIT 20").all() as any[];
    } catch {}
    for (const f of flights) {
      appendItem("flight", f.id, "flight", `${f.airline_name} ${f.flight_no} (${f.origin} -> ${f.destination})`, Number(f.total_fare || 0));
    }

    res.json({
      branch_id: branchId,
      currency_code: branchMeta.currency_code,
      items,
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.put("/admin/website/branch/services/:source/:refId", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_pages", "ليس لديك صلاحية إدارة وتخصيص خدمات الموقع الإلكتروني")) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const caps = getUserBranchWebsiteCapabilities(db, user, branchId);
    const source = String(req.params.source || "").trim();
    const refId = String(req.params.refId || "").trim();
    const body = req.body || {};

    const policy = db
      .prepare("SELECT * FROM website_central_service_policies WHERE service_source = ? AND service_ref_id = ?")
      .get(source, refId) as any;

    let customSvc: any = null;
    if (source === "custom_service" && /^\d+$/.test(refId)) {
      customSvc = db.prepare("SELECT * FROM website_custom_services WHERE id = ?").get(Number(refId)) as any;
    }

    const isMandatory = Number(policy?.is_mandatory ?? customSvc?.is_mandatory ?? 0) === 1;
    const policyAllowOverride = Number(policy?.allow_branch_override ?? customSvc?.allow_branch_override ?? 1) === 1;

    if (body.is_enabled !== undefined) {
      if (!caps.can_manage_services) {
        res.status(403).json({ error: "تخصيص تفعيل أو تعطيل الخدمات مقيد لهذا الفرع من الإدارة الرئيسية" });
        return;
      }
      if (isMandatory && body.is_enabled === false) {
        res.status(403).json({ error: "هذه الخدمة إلزامية من الإدارة الرئيسية ولا يمكن تعطيلها على مستوى الفرع" });
        return;
      }
    }

    const touchesPricing =
      body.custom_price !== undefined ||
      body.discount_percent !== undefined ||
      body.tax_rate !== undefined ||
      body.service_fee !== undefined ||
      body.currency_code !== undefined;

    if (touchesPricing) {
      if (!caps.can_manage_prices || !policyAllowOverride) {
        res.status(403).json({ error: "تعديل أسعار هذه الخدمة مقيد من الإدارة الرئيسية" });
        return;
      }
    }

    const branchRow = db.prepare("SELECT base_currency FROM branches WHERE id = ?").get(branchId) as any;
    const branchCfg = db.prepare("SELECT currency_code FROM website_branch_configs WHERE branch_id = ?").get(branchId) as any;
    const currCode = normalizeCurrencyName(body.currency_code || branchCfg?.currency_code || branchRow?.base_currency || "SAR");

    db.prepare(
      `INSERT INTO website_branch_service_overrides (
        service_source, service_ref_id, branch_id, is_enabled, custom_title, custom_subtitle,
        custom_price, currency_code, tax_rate, service_fee, discount_percent, notes, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(service_source, service_ref_id, branch_id) DO UPDATE SET
        is_enabled = excluded.is_enabled,
        custom_title = COALESCE(excluded.custom_title, custom_title),
        custom_subtitle = COALESCE(excluded.custom_subtitle, custom_subtitle),
        custom_price = excluded.custom_price,
        currency_code = excluded.currency_code,
        tax_rate = excluded.tax_rate,
        service_fee = excluded.service_fee,
        discount_percent = excluded.discount_percent,
        notes = COALESCE(excluded.notes, notes),
        updated_by = excluded.updated_by,
        updated_at = datetime('now', 'localtime')`
    ).run(
      source,
      refId,
      branchId,
      isMandatory ? 1 : body.is_enabled !== false ? 1 : 0,
      body.custom_title ?? null,
      body.custom_subtitle ?? null,
      body.custom_price !== undefined && body.custom_price !== "" && body.custom_price !== null ? Number(body.custom_price) : null,
      currCode,
      body.tax_rate !== undefined && body.tax_rate !== "" && body.tax_rate !== null ? Number(body.tax_rate) : null,
      body.service_fee !== undefined && body.service_fee !== "" && body.service_fee !== null ? Number(body.service_fee) : 0,
      body.discount_percent !== undefined ? Number(body.discount_percent) : 0,
      body.notes ?? null,
      user.id
    );

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تخصيص سعر/حالة الخدمة (${source}:${refId}) للفرع`,
      actionType: "update",
      entityType: "website_branch_service_overrides",
      branchId,
      module: "website",
      newData: body,
    });

    res.json({
      success: true,
      override: db
        .prepare("SELECT * FROM website_branch_service_overrides WHERE service_source = ? AND service_ref_id = ? AND branch_id = ?")
        .get(source, refId, branchId),
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// Branch Local Offers CRUD
router.get("/admin/website/branch/offers", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const localOffers = db
      .prepare("SELECT *, 0 as is_read_only FROM website_promotions WHERE scope_type = 'branch' AND branch_id = ? ORDER BY sort_order ASC, id DESC")
      .all(branchId);
    const centralOffers = db
      .prepare("SELECT *, 1 as is_read_only FROM website_promotions WHERE COALESCE(scope_type, 'global') != 'branch' ORDER BY sort_order ASC, id DESC")
      .all();

    res.json({ branch_id: branchId, local_offers: localOffers, central_offers: centralOffers });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.post("/admin/website/branch/offers", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_promos", "ليس لديك صلاحية إضافة عروض ترويجية للموقع الإلكتروني")) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const caps = getUserBranchWebsiteCapabilities(db, user, branchId);
    if (!caps.can_manage_offers) {
      res.status(403).json({ error: "إدارة العروض المحلية مقيدة لهذا الفرع وفق سياسة الإدارة الرئيسية" });
      return;
    }

    const body = req.body || {};
    if (!body.title || !String(body.title).trim()) {
      res.status(400).json({ error: "عنوان العرض مطلوب" });
      return;
    }

    const branchRow = db.prepare("SELECT content_approval_required FROM branches WHERE id = ?").get(branchId) as any;
    const needsApproval = Number(branchRow?.content_approval_required || 0) === 1 && !isHqWebsiteAdmin(user);
    const approvalStatus = needsApproval ? "pending_review" : "published";

    const info = db
      .prepare(
        `INSERT INTO website_promotions (
          title, subtitle, badge, discount_text, image_url, link_url, is_active, sort_order,
          scope_type, branch_id, promo_code, discount_percent, approval_status, publish_at, unpublish_at, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'branch', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(body.title).trim(),
        body.subtitle || "",
        body.badge || "",
        body.discount_text || "",
        body.image_url || "",
        body.link_url || "",
        body.is_active !== undefined ? (body.is_active ? 1 : 0) : 1,
        Number(body.sort_order || 0),
        branchId,
        body.promo_code ? String(body.promo_code).trim().toUpperCase() : null,
        Number(body.discount_percent || 0),
        approvalStatus,
        body.publish_at || null,
        body.unpublish_at || null,
        user.id
      );

    const createdId = Number(info.lastInsertRowid);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إضافة عرض محلي للفرع: ${body.title}`,
      actionType: "create",
      entityType: "website_promotions",
      entityId: createdId,
      branchId,
      module: "website",
      newData: body,
    });

    res.status(201).json(db.prepare("SELECT * FROM website_promotions WHERE id = ?").get(createdId));
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.put("/admin/website/branch/offers/:id", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_promos", "ليس لديك صلاحية تعديل العروض الترويجية للموقع الإلكتروني")) return;

  try {
    const existing = db.prepare("SELECT * FROM website_promotions WHERE id = ?").get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: "العرض غير موجود" });
      return;
    }
    if (existing.scope_type !== "branch" || !existing.branch_id) {
      res.status(403).json({ error: "لا يمكن للفرع تعديل العروض المركزية الصادرة عن الإدارة الرئيسية" });
      return;
    }
    assertRecordBranchAccess(user, existing.branch_id);
    const caps = getUserBranchWebsiteCapabilities(db, user, Number(existing.branch_id));
    if (!caps.can_manage_offers) {
      res.status(403).json({ error: "إدارة العروض المحلية مقيدة لهذا الفرع" });
      return;
    }

    const body = req.body || {};
    const branchRow = db.prepare("SELECT content_approval_required FROM branches WHERE id = ?").get(existing.branch_id) as any;
    const needsApproval = Number(branchRow?.content_approval_required || 0) === 1 && !isHqWebsiteAdmin(user);

    db.prepare(
      `UPDATE website_promotions SET
        title = ?, subtitle = ?, badge = ?, discount_text = ?, image_url = ?, link_url = ?,
        is_active = ?, promo_code = ?, discount_percent = ?, publish_at = ?, unpublish_at = ?,
        approval_status = ?
       WHERE id = ?`
    ).run(
      body.title ?? existing.title,
      body.subtitle ?? existing.subtitle,
      body.badge ?? existing.badge,
      body.discount_text ?? existing.discount_text,
      body.image_url ?? existing.image_url,
      body.link_url ?? existing.link_url,
      body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
      body.promo_code !== undefined ? (body.promo_code ? String(body.promo_code).trim().toUpperCase() : null) : existing.promo_code,
      body.discount_percent !== undefined ? Number(body.discount_percent) : existing.discount_percent,
      body.publish_at !== undefined ? body.publish_at || null : existing.publish_at,
      body.unpublish_at !== undefined ? body.unpublish_at || null : existing.unpublish_at,
      needsApproval ? "pending_review" : existing.approval_status || "published",
      req.params.id
    );

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تعديل عرض الفرع: ${body.title || existing.title}`,
      actionType: "update",
      entityType: "website_promotions",
      entityId: Number(req.params.id),
      branchId: Number(existing.branch_id),
      module: "website",
    });

    res.json(db.prepare("SELECT * FROM website_promotions WHERE id = ?").get(req.params.id));
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.delete("/admin/website/branch/offers/:id", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_promos", "ليس لديك صلاحية حذف العروض الترويجية للموقع الإلكتروني")) return;

  try {
    const existing = db.prepare("SELECT * FROM website_promotions WHERE id = ?").get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: "العرض غير موجود" });
      return;
    }
    if (existing.scope_type !== "branch" || !existing.branch_id) {
      res.status(403).json({ error: "لا يمكن للفرع حذف العروض المركزية" });
      return;
    }
    assertRecordBranchAccess(user, existing.branch_id);
    const caps = getUserBranchWebsiteCapabilities(db, user, Number(existing.branch_id));
    if (!caps.can_manage_offers) {
      res.status(403).json({ error: "إدارة العروض المحلية مقيدة لهذا الفرع" });
      return;
    }

    db.prepare("DELETE FROM website_promotions WHERE id = ?").run(req.params.id);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `حذف عرض محلي: ${existing.title}`,
      actionType: "delete",
      entityType: "website_promotions",
      entityId: Number(req.params.id),
      branchId: Number(existing.branch_id),
      module: "website",
    });
    res.status(204).send();
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// Branch Local Contents CRUD (respecting HQ content_approval_required workflow)
router.get("/admin/website/branch/contents", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const localContents = db
      .prepare("SELECT *, 0 as is_read_only FROM website_contents WHERE scope_type = 'branch' AND branch_id = ? ORDER BY sort_order ASC, id DESC")
      .all(branchId);
    const centralContents = db
      .prepare("SELECT *, 1 as is_read_only FROM website_contents WHERE scope_type != 'branch' ORDER BY sort_order ASC, id DESC")
      .all();

    res.json({ branch_id: branchId, local_contents: localContents, central_contents: centralContents });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.post("/admin/website/branch/contents", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_pages", "ليس لديك صلاحية إضافة صفحات ومحتوى للموقع الإلكتروني")) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const caps = getUserBranchWebsiteCapabilities(db, user, branchId);
    if (!caps.can_manage_content) {
      res.status(403).json({ error: "إدارة المحتوى المحلي مقيدة لهذا الفرع وفق سياسة الإدارة الرئيسية" });
      return;
    }

    const body = req.body || {};
    if (!body.title || !String(body.title).trim()) {
      res.status(400).json({ error: "عنوان المحتوى مطلوب" });
      return;
    }

    const branchRow = db.prepare("SELECT content_approval_required FROM branches WHERE id = ?").get(branchId) as any;
    const approvalReq = Number(branchRow?.content_approval_required || 0) === 1;
    const requestedStatus = String(body.status || "published");
    const effectiveStatus =
      requestedStatus === "draft"
        ? "draft"
        : approvalReq && !isHqWebsiteAdmin(user)
        ? "pending_review"
        : "published";

    const info = db
      .prepare(
        `INSERT INTO website_contents (
          content_type, scope_type, branch_id, title, subtitle, body, badge,
          image_url, link_url, status, publish_at, unpublish_at, sort_order, created_by, created_by_name
        ) VALUES (?, 'branch', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        body.content_type || "announcement",
        branchId,
        String(body.title).trim(),
        body.subtitle || "",
        body.body || "",
        body.badge || "",
        body.image_url || "",
        body.link_url || "",
        effectiveStatus,
        body.publish_at || null,
        body.unpublish_at || null,
        Number(body.sort_order || 0),
        user.id,
        user.name
      );

    const createdId = Number(info.lastInsertRowid);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إنشاء محتوى لفرع #${branchId}: ${body.title} (${effectiveStatus})`,
      actionType: "create",
      entityType: "website_contents",
      entityId: createdId,
      branchId,
      module: "website",
      newData: { status: effectiveStatus, title: body.title },
    });

    res.status(201).json(db.prepare("SELECT * FROM website_contents WHERE id = ?").get(createdId));
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.put("/admin/website/branch/contents/:id", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_pages", "ليس لديك صلاحية تعديل صفحات ومحتوى الموقع الإلكتروني")) return;

  try {
    const existing = db.prepare("SELECT * FROM website_contents WHERE id = ?").get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: "المحتوى غير موجود" });
      return;
    }
    if (existing.scope_type !== "branch" || !existing.branch_id || Number(existing.is_locked_by_hq) === 1) {
      res.status(403).json({ error: "لا يمكن تعديل محتوى الإدارة الرئيسية أو المحتوى المقفل مركزياً" });
      return;
    }
    assertRecordBranchAccess(user, existing.branch_id);
    const caps = getUserBranchWebsiteCapabilities(db, user, Number(existing.branch_id));
    if (!caps.can_manage_content) {
      res.status(403).json({ error: "إدارة المحتوى المحلي مقيدة لهذا الفرع" });
      return;
    }

    const body = req.body || {};
    const branchRow = db.prepare("SELECT content_approval_required FROM branches WHERE id = ?").get(existing.branch_id) as any;
    const approvalReq = Number(branchRow?.content_approval_required || 0) === 1;
    const requestedStatus = String(body.status ?? existing.status);
    const effectiveStatus =
      requestedStatus === "draft"
        ? "draft"
        : approvalReq && !isHqWebsiteAdmin(user)
        ? "pending_review"
        : "published";

    db.prepare(
      `UPDATE website_contents SET
        content_type = ?, title = ?, subtitle = ?, body = ?, badge = ?, image_url = ?, link_url = ?,
        status = ?, publish_at = ?, unpublish_at = ?, sort_order = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      body.content_type ?? existing.content_type,
      body.title ?? existing.title,
      body.subtitle ?? existing.subtitle,
      body.body ?? existing.body,
      body.badge ?? existing.badge,
      body.image_url ?? existing.image_url,
      body.link_url ?? existing.link_url,
      effectiveStatus,
      body.publish_at !== undefined ? body.publish_at || null : existing.publish_at,
      body.unpublish_at !== undefined ? body.unpublish_at || null : existing.unpublish_at,
      body.sort_order !== undefined ? Number(body.sort_order) : existing.sort_order,
      req.params.id
    );

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تعديل محتوى فرع: ${body.title || existing.title} (${effectiveStatus})`,
      actionType: "update",
      entityType: "website_contents",
      entityId: Number(req.params.id),
      branchId: Number(existing.branch_id),
      module: "website",
    });

    res.json(db.prepare("SELECT * FROM website_contents WHERE id = ?").get(req.params.id));
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.delete("/admin/website/branch/contents/:id", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_pages", "ليس لديك صلاحية حذف صفحات ومحتوى الموقع الإلكتروني")) return;

  try {
    const existing = db.prepare("SELECT * FROM website_contents WHERE id = ?").get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: "المحتوى غير موجود" });
      return;
    }
    if (existing.scope_type !== "branch" || !existing.branch_id || Number(existing.is_locked_by_hq) === 1) {
      res.status(403).json({ error: "لا يمكن حذف محتوى الإدارة الرئيسية" });
      return;
    }
    assertRecordBranchAccess(user, existing.branch_id);
    const caps = getUserBranchWebsiteCapabilities(db, user, Number(existing.branch_id));
    if (!caps.can_manage_content) {
      res.status(403).json({ error: "إدارة المحتوى المحلي مقيدة لهذا الفرع" });
      return;
    }

    db.prepare("DELETE FROM website_contents WHERE id = ?").run(req.params.id);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `حذف محتوى محلي للفرع: ${existing.title}`,
      actionType: "delete",
      entityType: "website_contents",
      entityId: Number(req.params.id),
      branchId: Number(existing.branch_id),
      module: "website",
    });
    res.status(204).send();
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// Branch Payment Settings
router.put("/admin/website/branch/payments", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;
  if (!requireGranularPermission(user, res, "perm_website_promos", "ليس لديك صلاحية تعديل إعدادات الدفع وبوابات التحصيل للموقع")) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const caps = getUserBranchWebsiteCapabilities(db, user, branchId);
    if (!caps.can_manage_payments) {
      res.status(403).json({ error: "تعديل وسائل الدفع والحسابات البنكية مقيد لهذا المستخدم" });
      return;
    }

    db.prepare("INSERT OR IGNORE INTO website_branch_configs (branch_id) VALUES (?)").run(branchId);
    const body = req.body || {};

    db.prepare(
      `UPDATE website_branch_configs SET
        payment_card_enabled = COALESCE(?, payment_card_enabled),
        payment_bank_enabled = COALESCE(?, payment_bank_enabled),
        payment_cash_enabled = COALESCE(?, payment_cash_enabled),
        payment_esaalat_enabled = COALESCE(?, payment_esaalat_enabled),
        bank_name = COALESCE(?, bank_name),
        bank_iban = COALESCE(?, bank_iban),
        bank_account_name = COALESCE(?, bank_account_name),
        updated_by = ?,
        updated_at = datetime('now', 'localtime')
       WHERE branch_id = ?`
    ).run(
      body.payment_card_enabled !== undefined ? (body.payment_card_enabled ? 1 : 0) : null,
      body.payment_bank_enabled !== undefined ? (body.payment_bank_enabled ? 1 : 0) : null,
      body.payment_cash_enabled !== undefined ? (body.payment_cash_enabled ? 1 : 0) : null,
      body.payment_esaalat_enabled !== undefined ? (body.payment_esaalat_enabled ? 1 : 0) : null,
      body.bank_name ?? null,
      body.bank_iban ?? null,
      body.bank_account_name ?? null,
      user.id,
      branchId
    );

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `تحديث إعدادات الدفع والتحويل البنكي للفرع #${branchId}`,
      actionType: "update",
      entityType: "website_branch_payments",
      entityId: branchId,
      branchId,
      module: "website",
      newData: {
        payment_card_enabled: body.payment_card_enabled,
        payment_bank_enabled: body.payment_bank_enabled,
        payment_cash_enabled: body.payment_cash_enabled,
        payment_esaalat_enabled: body.payment_esaalat_enabled,
        bank_name: body.bank_name,
      },
    });

    res.json({
      success: true,
      branch_config: db.prepare("SELECT * FROM website_branch_configs WHERE branch_id = ?").get(branchId),
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

// Branch Notifications & Audit Logs
router.get("/admin/website/branch/notifications", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const items = db
      .prepare(
        `SELECT * FROM system_notifications
         WHERE COALESCE(branch_id, 1) = ?
           AND category IN ('website_booking', 'website_inquiry', 'website_content')
         ORDER BY id DESC LIMIT 100`
      )
      .all(branchId);
    res.json(items);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

router.get("/admin/website/branch/audit-logs", (req, res) => {
  const user = requireWebsiteStaff(req, res);
  if (!user) return;

  try {
    const branchId = resolveTargetBranchForRequest(req, user);
    const logs = db
      .prepare(
        `SELECT a.*, b.name as branch_name
         FROM audit_logs a
         LEFT JOIN branches b ON b.id = COALESCE(a.branch_id, 1)
         WHERE COALESCE(a.branch_id, 1) = ?
           AND (COALESCE(a.module, '') = 'website' OR COALESCE(a.entity_type, '') LIKE 'website%' OR a.action LIKE 'WEBSITE_%')
         ORDER BY a.id DESC LIMIT 120`
      )
      .all(branchId);
    res.json(logs);
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err.message });
  }
});

export { SERVICE_CATEGORY_KEYS };
export default router;
