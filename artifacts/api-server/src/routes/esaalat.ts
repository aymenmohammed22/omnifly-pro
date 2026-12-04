import crypto from "node:crypto";
import { Router } from "express";
import { db } from "../lib/sqlite";
import { decryptHybridSecret, encryptHybridSecret, hashTokenSha256 } from "../lib/hybrid-crypto";
import { getAuthUser } from "./auth";
import { recordAuditLog } from "./audit";
import { hasGranularPermission, handleBranchAccessError } from "../lib/branch-access";
import { isHqWebsiteAdmin } from "../lib/website-branch-engine";

const router = Router();

function getGatewayOwnerId(): number {
  try {
    const primary = db.prepare("SELECT id FROM users WHERE id = 1").get() as { id: number } | undefined;
    if (primary?.id) return Number(primary.id);
    const first = db.prepare("SELECT id FROM users ORDER BY id ASC LIMIT 1").get() as { id: number } | undefined;
    return first?.id ? Number(first.id) : 1;
  } catch {
    return 1;
  }
}

function ensureEsaalatRows(ownerId: number): void {
  db.prepare("INSERT OR IGNORE INTO esaalat_settings (user_id) VALUES (?)").run(ownerId);
  db.prepare("INSERT OR IGNORE INTO esaalat_connections (user_id) VALUES (?)").run(ownerId);
}

function requireEsaalatAdmin(req: any, res: any) {
  const user = getAuthUser(req);
  if (!user) {
    res.status(401).json({ error: "غير مصرح: يرجى تسجيل الدخول" });
    return null;
  }
  const allowed =
    isHqWebsiteAdmin(user) ||
    hasGranularPermission(user, "perm_website_promos") ||
    hasGranularPermission(user, "perm_admin_settings");
  if (!allowed) {
    res.status(403).json({ error: "ليس لديك صلاحية إدارة إعدادات بوابة الدفع الإلكتروني (Esaalat)" });
    return null;
  }
  return user;
}

function maskPresence(encValue?: string | null): { has: boolean; masked: string } {
  const dec = decryptHybridSecret(encValue);
  const has = Boolean(dec && dec.trim().length > 0);
  return { has, masked: has ? "••••••••" : "" };
}

function sanitizeConnection(conn: any) {
  const clientSecret = maskPresence(conn?.client_secret_encrypted);
  const webhookSecret = maskPresence(conn?.webhook_secret_encrypted);
  const accessToken = maskPresence(conn?.access_token_encrypted);
  return {
    id: Number(conn?.id || 0),
    account_identifier: conn?.account_identifier || "",
    client_id: conn?.client_id || "",
    publishable_key: conn?.publishable_key || "",
    auth_mode: conn?.auth_mode || "client_credentials",
    base_url: conn?.base_url || "https://api.esaalat.com/api/v1",
    connection_status: conn?.connection_status || "disconnected",
    last_error: conn?.last_error || "",
    last_tested_at: conn?.last_tested_at || null,
    connected_at: conn?.connected_at || null,
    updated_at: conn?.updated_at || null,
    has_client_secret: clientSecret.has,
    client_secret_masked: clientSecret.masked,
    has_webhook_secret: webhookSecret.has,
    webhook_secret_masked: webhookSecret.masked,
    has_access_token: accessToken.has,
  };
}

function parseJsonSafe<T>(raw: any, fallback: T): T {
  if (!raw || typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function resolvePortalUrl(conn: any, settings: any): string {
  const extra = parseJsonSafe<Record<string, any>>(settings?.settings_json, {});
  const explicitPortal = String(extra.portal_url || process.env.OMNIFLY_ESAALAT_CHECKOUT_URL || "").trim();
  if (explicitPortal) return explicitPortal.replace(/\/+$/, "");
  const baseUrl = String(conn?.base_url || "").trim();
  if (baseUrl.includes("sandbox")) return "https://sandbox-checkout.esaalat.com";
  return "https://checkout.esaalat.com";
}

function computeEsaalatSessionSecret(conn: any): string {
  const wh = decryptHybridSecret(conn?.webhook_secret_encrypted);
  if (wh && wh.trim()) return wh.trim();
  const cs = decryptHybridSecret(conn?.client_secret_encrypted);
  if (cs && cs.trim()) return cs.trim();
  return process.env.OMNIFLY_ESAALAT_SIGNING_SECRET || process.env.OMNIFLY_SYNC_SECRET || "OMNIFLY-ESAALAT-SESSION-HMAC-KEY";
}

function signSessionToken(payloadObj: Record<string, any>, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `OMNI-ESA.${encoded}.${sig}`;
}

function computeVerificationProof(externalOrderId: string, amount: number, currency: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${externalOrderId}|${Number(amount).toFixed(2)}|${String(currency).toUpperCase()}`)
    .digest("hex");
}

function timingSafeHexOrTextEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function logVerificationEvent(params: {
  ownerId: number;
  transactionId?: number | null;
  externalOrderId?: string | null;
  intentId?: string | null;
  eventType: string;
  signatureValid?: number | null;
  verificationResult: string;
  httpStatus?: number | null;
  message?: string | null;
  rawPayload?: any;
}): void {
  try {
    db.prepare(
      `INSERT INTO esaalat_verification_logs (
        user_id, transaction_id, external_order_id, intent_id, event_type,
        signature_valid, verification_result, http_status, message, raw_payload
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.ownerId,
      params.transactionId ?? null,
      params.externalOrderId ?? null,
      params.intentId ?? null,
      params.eventType,
      params.signatureValid ?? null,
      params.verificationResult,
      params.httpStatus ?? null,
      params.message ?? null,
      params.rawPayload !== undefined ? JSON.stringify(params.rawPayload) : null
    );
  } catch {}
}

function isPlaceholderMask(val: any): boolean {
  const s = String(val ?? "").trim();
  return !s || /^[•*]+$/.test(s);
}

// ============================================================================
// PUBLIC ENDPOINTS FOR CUSTOMER PORTAL CHECKOUT & WEBHOOKS
// ============================================================================

// 1. Public Available Esaalat Methods & Branch Eligibility
router.get("/public/esaalat/methods", (req, res) => {
  try {
    const ownerId = getGatewayOwnerId();
    ensureEsaalatRows(ownerId);

    const settings = db.prepare("SELECT * FROM esaalat_settings WHERE user_id = ?").get(ownerId) as any;
    const conn = db.prepare("SELECT * FROM esaalat_connections WHERE user_id = ?").get(ownerId) as any;

    let branchAllowed = true;
    const branchIdRaw = req.query?.branch_id ? Number(req.query.branch_id) : null;
    if (branchIdRaw && Number.isFinite(branchIdRaw) && branchIdRaw > 0) {
      const wbc = db
        .prepare("SELECT payment_esaalat_enabled FROM website_branch_configs WHERE branch_id = ?")
        .get(branchIdRaw) as { payment_esaalat_enabled?: number | null } | undefined;
      if (wbc && wbc.payment_esaalat_enabled !== null && wbc.payment_esaalat_enabled !== undefined) {
        branchAllowed = Number(wbc.payment_esaalat_enabled) === 1;
      }
    }

    const globalEnabled = Number(settings?.is_enabled || 0) === 1;
    const isEnabled = globalEnabled && branchAllowed;

    const accounts = isEnabled
      ? (db
          .prepare(
            `SELECT id, esaalat_account_id, account_name, service_name, account_type, currency, is_default
             FROM esaalat_accounts
             WHERE user_id = ? AND COALESCE(is_active, 1) = 1
             ORDER BY COALESCE(is_default, 0) DESC, id ASC`
          )
          .all(ownerId) as any[])
      : [];

    const extra = parseJsonSafe<Record<string, any>>(settings?.settings_json, {});

    res.json({
      isEnabled,
      displayName: settings?.custom_display_name || "الدفع الإلكتروني عبر إيصالات (Esaalat)",
      description:
        extra.description ||
        (Number(settings?.show_testing_wallet || 0) === 1
          ? "بوابة الدفع الإلكتروني الفوري (وضع الاختبار التجريبي مفعّل)"
          : "ادفع بأمان عبر المحافظ والبنوك المحلية المعتمدة في بوابة Esaalat"),
      presentationMode: settings?.presentation_mode || "modal",
      portalUrl: resolvePortalUrl(conn, settings),
      supportedCurrencies: parseJsonSafe<string[]>(settings?.supported_currencies, ["YER", "SAR"]),
      minAmount: Number(settings?.min_amount || 0),
      maxAmount: Number(settings?.max_amount || 0),
      accounts: accounts.map((a) => ({
        id: a.esaalat_account_id || String(a.id),
        dbId: Number(a.id),
        esaalat_account_id: a.esaalat_account_id,
        accountName: a.account_name,
        label: a.account_name,
        serviceName: a.service_name,
        providerName: a.service_name,
        accountType: a.account_type || "wallet",
        currency: a.currency || "YER",
        isDefault: Number(a.is_default || 0) === 1,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ isEnabled: false, error: err?.message || "تعذر جلب طرق دفع Esaalat" });
  }
});

// 2. Create Server-Signed Checkout Session (Amount ALWAYS computed from DB booking)
router.post("/public/esaalat/create-session", async (req, res) => {
  try {
    const ownerId = getGatewayOwnerId();
    ensureEsaalatRows(ownerId);

    const orderId = Number(req.body?.orderId || req.body?.booking_id || 0);
    const preferredAccountId = req.body?.preferredAccountId ? String(req.body.preferredAccountId).trim() : null;

    if (!Number.isFinite(orderId) || orderId <= 0) {
      res.status(400).json({ error: "معرف الحجز غير صالح لإنشاء جلسة الدفع" });
      return;
    }

    const booking = db.prepare("SELECT * FROM website_online_bookings WHERE id = ?").get(orderId) as any;
    if (!booking) {
      res.status(404).json({ error: "طلب الحجز غير موجود" });
      return;
    }
    if (booking.booking_status === "rejected") {
      res.status(409).json({ error: "تم رفض هذا الحجز مسبقاً ولا يمكن سداده" });
      return;
    }
    if (booking.payment_status === "paid") {
      res.status(409).json({ error: "تم سداد هذا الحجز مسبقاً" });
      return;
    }

    const alreadyPaidTx = db
      .prepare(
        `SELECT id, external_order_id FROM esaalat_transactions
         WHERE order_id = ? AND order_type = 'website_booking' AND payment_status = 'paid' LIMIT 1`
      )
      .get(orderId) as any;
    if (alreadyPaidTx) {
      res.status(409).json({ error: "يوجد سداد مكتمل مسجل لهذا الحجز مسبقاً" });
      return;
    }

    const settings = db.prepare("SELECT * FROM esaalat_settings WHERE user_id = ?").get(ownerId) as any;
    const conn = db.prepare("SELECT * FROM esaalat_connections WHERE user_id = ?").get(ownerId) as any;

    if (Number(settings?.is_enabled || 0) !== 1) {
      res.status(400).json({ error: "بوابة الدفع الإلكتروني (Esaalat) غير مفعلة حالياً" });
      return;
    }

    if (booking.branch_id) {
      const wbc = db
        .prepare("SELECT payment_esaalat_enabled FROM website_branch_configs WHERE branch_id = ?")
        .get(Number(booking.branch_id)) as { payment_esaalat_enabled?: number | null } | undefined;
      if (wbc && wbc.payment_esaalat_enabled !== null && wbc.payment_esaalat_enabled !== undefined && Number(wbc.payment_esaalat_enabled) !== 1) {
        res.status(400).json({ error: "الدفع عبر Esaalat غير متاح لهذا الفرع" });
        return;
      }
    }

    const amount = Number(booking.total_amount || 0);
    const currency = String(booking.currency_code || booking.currency || "YER").toUpperCase();
    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: "قيمة الحجز غير صالحة للسداد الإلكتروني" });
      return;
    }

    const minAmount = Number(settings?.min_amount || 0);
    const maxAmount = Number(settings?.max_amount || 0);
    if (minAmount > 0 && amount < minAmount) {
      res.status(400).json({ error: `الحد الأدنى للدفع عبر Esaalat هو ${minAmount} ${currency}` });
      return;
    }
    if (maxAmount > 0 && amount > maxAmount) {
      res.status(400).json({ error: `الحد الأقصى للدفع عبر Esaalat هو ${maxAmount} ${currency}` });
      return;
    }

    let selectedAccount: any = null;
    if (preferredAccountId) {
      selectedAccount = db
        .prepare(
          `SELECT * FROM esaalat_accounts
           WHERE user_id = ? AND COALESCE(is_active, 1) = 1
             AND (esaalat_account_id = ? OR CAST(id AS TEXT) = ?)
           LIMIT 1`
        )
        .get(ownerId, preferredAccountId, preferredAccountId);
    } else if (settings?.default_account_id) {
      selectedAccount = db
        .prepare(
          `SELECT * FROM esaalat_accounts
           WHERE user_id = ? AND COALESCE(is_active, 1) = 1 AND esaalat_account_id = ? LIMIT 1`
        )
        .get(ownerId, String(settings.default_account_id));
    }

    const externalOrderId = `OMNI-ESA-${orderId}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const portalUrl = resolvePortalUrl(conn, settings);
    const sessionSecret = computeEsaalatSessionSecret(conn);
    const baseUrl = String(conn?.base_url || "").trim().replace(/\/+$/, "");
    const decryptedClientSecret = decryptHybridSecret(conn?.client_secret_encrypted);
    const hasLiveCredentials = Boolean(
      conn?.client_id &&
        decryptedClientSecret &&
        baseUrl &&
        conn?.connection_status === "connected" &&
        Number(settings?.show_testing_wallet || 0) !== 1
    );

    let sessionToken = "";
    let intentId: string | null = null;
    let rawResponse: any = { mode: "sandbox_signed" };

    if (hasLiveCredentials) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const decryptedAccessToken = decryptHybridSecret(conn?.access_token_encrypted);
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          "X-Client-Id": String(conn.client_id),
        };
        if (decryptedAccessToken) {
          headers["Authorization"] = `Bearer ${decryptedAccessToken}`;
        } else {
          headers["X-Client-Secret"] = String(decryptedClientSecret);
        }

        const resp = await fetch(`${baseUrl}/checkout/sessions`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            external_order_id: externalOrderId,
            amount: amount.toFixed(2),
            currency,
            account_id: selectedAccount?.esaalat_account_id || undefined,
            customer_name: booking.customer_name,
            customer_phone: booking.customer_phone,
            description: `${booking.service_title || "حجز موقع"} (${booking.booking_ref})`,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        const liveData: any = await resp.json().catch(() => ({}));
        if (!resp.ok || (!liveData?.sessionToken && !liveData?.session_token && !liveData?.token)) {
          res.status(502).json({
            error: liveData?.message || liveData?.error || "رفض خادم Esaalat إنشاء جلسة الدفع",
          });
          return;
        }
        sessionToken = String(liveData.sessionToken || liveData.session_token || liveData.token);
        intentId = liveData.intentId || liveData.intent_id || null;
        rawResponse = liveData;
      } catch (netErr: any) {
        res.status(502).json({
          error: `تعذر الاتصال بخادم Esaalat: ${netErr?.message || "انتهت مهلة الاتصال"}`,
        });
        return;
      }
    } else {
      sessionToken = signSessionToken(
        {
          externalOrderId,
          orderId,
          bookingRef: booking.booking_ref,
          amount: Number(amount.toFixed(2)),
          currency,
          accountId: selectedAccount?.esaalat_account_id || null,
          iat: Date.now(),
          exp: Date.now() + 30 * 60 * 1000,
        },
        sessionSecret
      );
      intentId = `INT-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
    }

    const sessionTokenHash = hashTokenSha256(sessionToken);

    const txId = db.transaction(() => {
      // Expire superseded pending sessions for the same booking to keep active session deterministic
      db.prepare(
        `UPDATE esaalat_transactions
         SET payment_status = 'superseded', updated_at = datetime('now', 'localtime')
         WHERE order_id = ? AND order_type = 'website_booking' AND payment_status = 'pending'`
      ).run(orderId);

      const ins = db
        .prepare(
          `INSERT INTO esaalat_transactions (
            user_id, order_id, order_type, external_order_id, session_token_hash,
            intent_id, portal_url, esaalat_account_id, service_name,
            amount, expected_gateway_amount, currency, payment_status, verification_status, raw_response
          ) VALUES (?, ?, 'website_booking', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'unverified', ?)`
        )
        .run(
          ownerId,
          orderId,
          externalOrderId,
          sessionTokenHash,
          intentId,
          portalUrl,
          selectedAccount?.esaalat_account_id || null,
          selectedAccount?.service_name || null,
          amount,
          amount.toFixed(2),
          currency,
          JSON.stringify(rawResponse)
        );
      return Number(ins.lastInsertRowid);
    })();

    logVerificationEvent({
      ownerId,
      transactionId: txId,
      externalOrderId,
      intentId,
      eventType: "session_created",
      signatureValid: 1,
      verificationResult: "pending",
      httpStatus: 201,
      message: `تم إنشاء جلسة دفع مشفرة للحجز ${booking.booking_ref}`,
      rawPayload: { amount, currency, accountId: selectedAccount?.esaalat_account_id || null },
    });

    res.status(201).json({
      success: true,
      transactionId: txId,
      externalOrderId,
      intentId,
      sessionToken,
      portalUrl,
      presentationMode: settings?.presentation_mode || "modal",
      amount,
      currency,
      accountId: selectedAccount?.esaalat_account_id || null,
      sandboxMode: !hasLiveCredentials,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "حدث خطأ أثناء إنشاء جلسة الدفع" });
  }
});

function applyVerifiedPaymentTx(params: {
  ownerId: number;
  txId: number;
  paidAmount: number;
  reference: string;
  verificationSource: string;
  intentId?: string | null;
  intentCode?: string | null;
  rawPayload?: any;
}) {
  return db.transaction(() => {
    const tx = db.prepare("SELECT * FROM esaalat_transactions WHERE id = ?").get(params.txId) as any;
    if (!tx) {
      return { ok: false, statusCode: 404, status: "failed", message: "المعاملة غير موجودة" };
    }

    if (tx.payment_status === "paid" && tx.verification_status === "verified") {
      return {
        ok: true,
        alreadyPaid: true,
        statusCode: 200,
        status: "paid",
        message: "تم تأكيد وتوثيق عملية الدفع مسبقاً",
        transaction: tx,
      };
    }

    const otherPaid = db
      .prepare(
        `SELECT id, external_order_id FROM esaalat_transactions
         WHERE order_id = ? AND order_type = ? AND id != ? AND payment_status = 'paid' LIMIT 1`
      )
      .get(tx.order_id, tx.order_type, tx.id) as any;

    if (otherPaid) {
      return {
        ok: false,
        statusCode: 409,
        status: "failed",
        message: "تم سداد هذا الطلب بالفعل عبر معاملة أخرى",
      };
    }

    const expected = Number(tx.amount || 0);
    if (!Number.isFinite(params.paidAmount) || Math.abs(params.paidAmount - expected) > 0.01) {
      db.prepare(
        `UPDATE esaalat_transactions
         SET payment_status = 'wrong_amount',
             verification_status = 'failed',
             paid_amount = ?,
             failure_reason = ?,
             raw_response = ?,
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        params.paidAmount,
        `مبلغ غير مطابق: المتوقع ${expected}، المستلم ${params.paidAmount}`,
        params.rawPayload ? JSON.stringify(params.rawPayload) : tx.raw_response,
        tx.id
      );

      logVerificationEvent({
        ownerId: params.ownerId,
        transactionId: tx.id,
        externalOrderId: tx.external_order_id,
        intentId: params.intentId || tx.intent_id,
        eventType: `${params.verificationSource}_wrong_amount`,
        signatureValid: 1,
        verificationResult: "wrong_amount",
        httpStatus: 400,
        message: `رفض التوثيق لاختلاف المبلغ (${params.paidAmount} != ${expected})`,
        rawPayload: params.rawPayload,
      });

      const updatedWrong = db.prepare("SELECT * FROM esaalat_transactions WHERE id = ?").get(tx.id);
      return {
        ok: false,
        statusCode: 200,
        status: "wrong_amount",
        message: "المبلغ المدفوع غير مطابق لقيمة الحجز المطلوبة",
        transaction: updatedWrong,
      };
    }

    db.prepare(
      `UPDATE esaalat_transactions
       SET payment_status = 'paid',
           verification_status = 'verified',
           verification_source = ?,
           paid_amount = ?,
           transaction_reference = ?,
           intent_id = COALESCE(?, intent_id),
           intent_code = COALESCE(?, intent_code),
           verified_at = datetime('now', 'localtime'),
           failure_reason = NULL,
           raw_response = ?,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      params.verificationSource,
      params.paidAmount,
      params.reference,
      params.intentId || null,
      params.intentCode || null,
      params.rawPayload ? JSON.stringify(params.rawPayload) : tx.raw_response,
      tx.id
    );

    if (tx.order_id && tx.order_type === "website_booking") {
      const booking = db.prepare("SELECT * FROM website_online_bookings WHERE id = ?").get(tx.order_id) as any;
      if (booking) {
        db.prepare(
          `UPDATE website_online_bookings
           SET payment_status = 'paid',
               payment_method = 'esaalat',
               esaalat_transaction_id = ?,
               esaalat_reference = ?
           WHERE id = ?`
        ).run(tx.id, params.reference || tx.external_order_id, booking.id);

        if (booking.invoice_id) {
          db.prepare(
            `UPDATE travel_invoices
             SET payment_status = 'paid',
                 payment_method = 'esaalat',
                 paid_amount = grand_total,
                 remaining_amount = 0
             WHERE id = ? AND payment_status != 'paid'`
          ).run(booking.invoice_id);
        }
      }
    }

    logVerificationEvent({
      ownerId: params.ownerId,
      transactionId: tx.id,
      externalOrderId: tx.external_order_id,
      intentId: params.intentId || tx.intent_id,
      eventType: `${params.verificationSource}_verified`,
      signatureValid: 1,
      verificationResult: "paid",
      httpStatus: 200,
      message: `تم التحقق من الدفع وتوثيق المعاملة ${tx.external_order_id}`,
      rawPayload: params.rawPayload,
    });

    const updatedTx = db.prepare("SELECT * FROM esaalat_transactions WHERE id = ?").get(tx.id);
    return {
      ok: true,
      alreadyPaid: false,
      statusCode: 200,
      status: "paid",
      message: "تم التحقق من الدفع وتأكيد السداد بنجاح",
      transaction: updatedTx,
    };
  })();
}

// 3. Verify Payment Status Server-Side
router.post("/public/esaalat/verify", async (req, res) => {
  try {
    const ownerId = getGatewayOwnerId();
    ensureEsaalatRows(ownerId);

    const externalOrderId = String(req.body?.externalOrderId || req.body?.external_order_id || "").trim();
    const intentId = req.body?.intentId ? String(req.body.intentId).trim() : null;
    const intentCode = req.body?.intentCode ? String(req.body.intentCode).trim() : null;
    const requestedStatus = String(req.body?.status || "").trim().toUpperCase();

    if (!externalOrderId) {
      res.status(400).json({ error: "رقم الطلب الخارجي (externalOrderId) مطلوب للتحقق" });
      return;
    }

    const tx = db.prepare("SELECT * FROM esaalat_transactions WHERE external_order_id = ?").get(externalOrderId) as any;
    if (!tx) {
      res.status(404).json({ error: "لم يتم العثور على جلسة الدفع المطلوبة" });
      return;
    }

    // Already verified & paid -> deterministic idempotent response
    if (tx.payment_status === "paid" && tx.verification_status === "verified") {
      res.json({
        verified: true,
        status: "paid",
        message: "تم الدفع والتحقق مسبقاً بنجاح",
        transaction: tx,
      });
      return;
    }

    // Non-paid terminal status reports from checkout iframe/redirect
    if (["CANCELLED", "EXPIRED", "FAILED", "WRONG_AMOUNT"].includes(requestedStatus)) {
      const normalized = requestedStatus.toLowerCase();
      if (tx.payment_status === "pending") {
        db.prepare(
          `UPDATE esaalat_transactions
           SET payment_status = ?, intent_code = COALESCE(?, intent_code), updated_at = datetime('now', 'localtime')
           WHERE id = ? AND payment_status = 'pending'`
        ).run(normalized, intentCode, tx.id);
      }
      const msgMap: Record<string, string> = {
        cancelled: "تم إلغاء عملية الدفع من قبل المستخدم",
        expired: "انتهت صلاحية جلسة الدفع",
        failed: "فشلت عملية الدفع عبر البوابة",
        wrong_amount: "المبلغ المدفوع غير مطابق لقيمة الحجز",
      };
      logVerificationEvent({
        ownerId,
        transactionId: tx.id,
        externalOrderId,
        intentId: intentId || tx.intent_id,
        eventType: `client_${normalized}`,
        signatureValid: 0,
        verificationResult: normalized,
        httpStatus: 200,
        message: msgMap[normalized],
        rawPayload: req.body,
      });
      res.json({
        verified: false,
        status: normalized,
        message: msgMap[normalized] || "لم تكتمل عملية الدفع",
        transaction: db.prepare("SELECT * FROM esaalat_transactions WHERE id = ?").get(tx.id),
      });
      return;
    }

    const settings = db.prepare("SELECT * FROM esaalat_settings WHERE user_id = ?").get(ownerId) as any;
    const conn = db.prepare("SELECT * FROM esaalat_connections WHERE user_id = ?").get(ownerId) as any;
    const baseUrl = String(conn?.base_url || "").trim().replace(/\/+$/, "");
    const decryptedClientSecret = decryptHybridSecret(conn?.client_secret_encrypted);
    const hasLiveCredentials = Boolean(
      conn?.client_id &&
        decryptedClientSecret &&
        baseUrl &&
        conn?.connection_status === "connected" &&
        Number(settings?.show_testing_wallet || 0) !== 1
    );

    if (hasLiveCredentials) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const decryptedAccessToken = decryptHybridSecret(conn?.access_token_encrypted);
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          "X-Client-Id": String(conn.client_id),
        };
        if (decryptedAccessToken) {
          headers["Authorization"] = `Bearer ${decryptedAccessToken}`;
        } else {
          headers["X-Client-Secret"] = String(decryptedClientSecret);
        }

        const resp = await fetch(`${baseUrl}/orders/${encodeURIComponent(externalOrderId)}`, {
          method: "GET",
          headers,
          signal: controller.signal,
        });
        clearTimeout(timeout);
        const gatewayData: any = await resp.json().catch(() => ({}));
        const gwStatus = String(gatewayData?.payment_status || gatewayData?.status || "").toUpperCase();
        const gwAmount = Number(gatewayData?.paid_amount ?? gatewayData?.amount ?? tx.amount);
        const gwCurrency = String(gatewayData?.currency || tx.currency).toUpperCase();

        if (resp.ok && (gwStatus === "PAID" || gwStatus === "SUCCESS" || gwStatus === "COMPLETED")) {
          if (gwCurrency !== String(tx.currency).toUpperCase()) {
            res.json({
              verified: false,
              status: "wrong_amount",
              message: `العملة المستلمة (${gwCurrency}) لا تطابق عملة الحجز (${tx.currency})`,
            });
            return;
          }
          const applied = applyVerifiedPaymentTx({
            ownerId,
            txId: tx.id,
            paidAmount: gwAmount,
            reference: String(gatewayData?.reference || gatewayData?.transaction_reference || externalOrderId),
            verificationSource: "api_poll",
            intentId: intentId || gatewayData?.intent_id,
            intentCode: intentCode || gatewayData?.intent_code,
            rawPayload: gatewayData,
          });
          res.status(applied.statusCode).json({
            verified: applied.ok,
            status: applied.status,
            message: applied.message,
            transaction: applied.transaction,
          });
          return;
        }
      } catch (err: any) {
        logVerificationEvent({
          ownerId,
          transactionId: tx.id,
          externalOrderId,
          eventType: "api_poll_error",
          signatureValid: 0,
          verificationResult: "pending",
          httpStatus: 502,
          message: err?.message || "تعذر الاستعلام من بوابة Esaalat",
        });
      }
    }

    // In sandbox/testing wallet mode OR cryptographic server-issued intent proof verification:
    const sessionSecret = computeEsaalatSessionSecret(conn);
    const expectedProof = computeVerificationProof(externalOrderId, Number(tx.amount), tx.currency, sessionSecret);
    const proofProvided = Boolean(intentCode && timingSafeHexOrTextEqual(intentCode, expectedProof));

    if (proofProvided) {
      const applied = applyVerifiedPaymentTx({
        ownerId,
        txId: tx.id,
        paidAmount: Number(tx.amount),
        reference: `ESA-${externalOrderId.slice(-8)}`,
        verificationSource: Number(settings?.show_testing_wallet || 0) === 1 ? "sandbox_proof" : "signed_intent",
        intentId: intentId || tx.intent_id,
        intentCode,
        rawPayload: { verifiedBy: "hmac_proof" },
      });
      res.status(applied.statusCode).json({
        verified: applied.ok,
        status: applied.status,
        message: applied.message,
        transaction: applied.transaction,
      });
      return;
    }

    // Without live API confirmation, webhook receipt, or HMAC proof -> NEVER mark paid from client status alone!
    logVerificationEvent({
      ownerId,
      transactionId: tx.id,
      externalOrderId,
      intentId: intentId || tx.intent_id,
      eventType: "verify_poll_pending",
      signatureValid: 0,
      verificationResult: "pending",
      httpStatus: 200,
      message: "تم التحقق: لم يرد تأكيد سداد معتمد من خادم Esaalat بعد",
    });

    res.json({
      verified: false,
      status: tx.payment_status === "wrong_amount" ? "wrong_amount" : "pending",
      message: "لم يظهر تأكيد السداد الموثق من خادم Esaalat بعد",
      transaction: tx,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "تعذر التحقق من حالة الدفع" });
  }
});

// 4. Esaalat Webhook Receiver (HMAC Signature Protected + Replay/Double-Pay Safe)
router.post("/public/esaalat/webhook", (req, res) => {
  try {
    const ownerId = getGatewayOwnerId();
    ensureEsaalatRows(ownerId);
    const conn = db.prepare("SELECT * FROM esaalat_connections WHERE user_id = ?").get(ownerId) as any;
    const webhookSecret = decryptHybridSecret(conn?.webhook_secret_encrypted);

    if (!webhookSecret || !webhookSecret.trim()) {
      res.status(403).json({ error: "مفتاح Webhook غير مُعد على الخادم — تم رفض الإشعار لحماية العمليات المالية" });
      return;
    }

    const sigHeader = String(
      req.headers["x-esaalat-signature"] ||
        req.headers["x-webhook-signature"] ||
        req.headers["x-signature"] ||
        ""
    ).trim();

    if (!sigHeader) {
      logVerificationEvent({
        ownerId,
        externalOrderId: req.body?.external_order_id || req.body?.externalOrderId || null,
        eventType: "webhook_missing_signature",
        signatureValid: 0,
        verificationResult: "rejected",
        httpStatus: 401,
        message: "إشعار Webhook بدون توقيع أمني",
      });
      res.status(401).json({ error: "توقيع الـ Webhook مفقود" });
      return;
    }

    const payloadRaw = JSON.stringify(req.body || {});
    const expectedHmac = crypto.createHmac("sha256", webhookSecret.trim()).update(payloadRaw).digest("hex");
    const cleanSig = sigHeader.replace(/^sha256=/i, "");
    const signatureOk =
      timingSafeHexOrTextEqual(cleanSig.toLowerCase(), expectedHmac.toLowerCase()) ||
      timingSafeHexOrTextEqual(sigHeader, webhookSecret.trim());

    if (!signatureOk) {
      logVerificationEvent({
        ownerId,
        externalOrderId: req.body?.external_order_id || req.body?.externalOrderId || null,
        eventType: "webhook_invalid_signature",
        signatureValid: 0,
        verificationResult: "rejected",
        httpStatus: 403,
        message: "توقيع Webhook غير صحيح",
      });
      res.status(403).json({ error: "توقيع الـ Webhook غير صالح" });
      return;
    }

    const externalOrderId = String(req.body?.external_order_id || req.body?.externalOrderId || "").trim();
    const tx = externalOrderId
      ? (db.prepare("SELECT * FROM esaalat_transactions WHERE external_order_id = ?").get(externalOrderId) as any)
      : null;

    if (!tx) {
      res.status(404).json({ error: "لم يتم العثور على المعاملة المرتبطة بالـ Webhook" });
      return;
    }

    const eventStatus = String(req.body?.status || req.body?.payment_status || req.body?.event || "").toUpperCase();
    if (["PAID", "PAYMENT.SUCCEEDED", "SUCCEEDED", "SUCCESS", "COMPLETED"].includes(eventStatus)) {
      const paidAmount = Number(req.body?.paid_amount ?? req.body?.amount ?? tx.amount);
      const currency = String(req.body?.currency || tx.currency).toUpperCase();
      if (currency !== String(tx.currency).toUpperCase()) {
        res.status(400).json({ error: "عملة العملية غير مطابقة" });
        return;
      }

      const applied = applyVerifiedPaymentTx({
        ownerId,
        txId: tx.id,
        paidAmount,
        reference: String(req.body?.transaction_reference || req.body?.reference || externalOrderId),
        verificationSource: "webhook",
        intentId: req.body?.intent_id || req.body?.intentId || null,
        intentCode: req.body?.intent_code || req.body?.intentCode || null,
        rawPayload: req.body,
      });

      res.status(applied.statusCode).json({
        success: applied.ok,
        status: applied.status,
        message: applied.message,
      });
      return;
    }

    const mapped = eventStatus.includes("CANCEL")
      ? "cancelled"
      : eventStatus.includes("EXPIRE")
      ? "expired"
      : "failed";
    if (tx.payment_status === "pending") {
      db.prepare(
        `UPDATE esaalat_transactions
         SET payment_status = ?, raw_response = ?, updated_at = datetime('now', 'localtime')
         WHERE id = ? AND payment_status = 'pending'`
      ).run(mapped, JSON.stringify(req.body || {}), tx.id);
    }

    logVerificationEvent({
      ownerId,
      transactionId: tx.id,
      externalOrderId,
      eventType: `webhook_${mapped}`,
      signatureValid: 1,
      verificationResult: mapped,
      httpStatus: 200,
      message: `تم استلام إشعار Webhook بحالة ${mapped}`,
      rawPayload: req.body,
    });

    res.json({ success: true, status: mapped });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "خطأ في معالجة إشعار Webhook" });
  }
});

// ============================================================================
// ADMIN ESAALAT GATEWAY SETTINGS, CREDENTIALS & LOGS
// ============================================================================

// 5. Admin Get Esaalat Config (Secrets Strictly Masked)
router.get("/admin/esaalat/config", (req, res) => {
  const user = requireEsaalatAdmin(req, res);
  if (!user) return;
  try {
    const ownerId = getGatewayOwnerId();
    ensureEsaalatRows(ownerId);
    const settings = db.prepare("SELECT * FROM esaalat_settings WHERE user_id = ?").get(ownerId) as any;
    const conn = db.prepare("SELECT * FROM esaalat_connections WHERE user_id = ?").get(ownerId) as any;
    const accounts = db
      .prepare("SELECT * FROM esaalat_accounts WHERE user_id = ? ORDER BY COALESCE(is_default, 0) DESC, id ASC")
      .all(ownerId) as any[];

    res.json({
      settings: {
        is_enabled: Number(settings?.is_enabled || 0) === 1,
        default_account_id: settings?.default_account_id || "",
        auto_verification: Number(settings?.auto_verification ?? 1) === 1,
        payment_success_notification: Number(settings?.payment_success_notification ?? 1) === 1,
        custom_display_name: settings?.custom_display_name || "الدفع الإلكتروني عبر إيصالات (Esaalat)",
        supported_currencies: parseJsonSafe<string[]>(settings?.supported_currencies, ["YER", "SAR"]),
        min_amount: Number(settings?.min_amount || 0),
        max_amount: Number(settings?.max_amount || 0),
        presentation_mode: settings?.presentation_mode || "modal",
        show_testing_wallet: Number(settings?.show_testing_wallet || 0) === 1,
        settings_json: parseJsonSafe<Record<string, any>>(settings?.settings_json, {}),
      },
      connection: sanitizeConnection(conn),
      accounts,
      webhook_url_hint: "/api/public/esaalat/webhook",
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "تعذر قراءة إعدادات Esaalat" });
  }
});

// 6. Admin Update Esaalat Settings & Encrypted Credentials
router.put("/admin/esaalat/config", (req, res) => {
  const user = requireEsaalatAdmin(req, res);
  if (!user) return;
  try {
    const ownerId = getGatewayOwnerId();
    ensureEsaalatRows(ownerId);

    const body = req.body || {};
    const connInput = body.connection || body;
    const setInput = body.settings || body;

    const existingConn = db.prepare("SELECT * FROM esaalat_connections WHERE user_id = ?").get(ownerId) as any;

    const nextClientSecretEnc = connInput.clear_client_secret
      ? ""
      : !isPlaceholderMask(connInput.client_secret)
      ? encryptHybridSecret(String(connInput.client_secret).trim())
      : existingConn?.client_secret_encrypted || "";

    const nextWebhookSecretEnc = connInput.clear_webhook_secret
      ? ""
      : !isPlaceholderMask(connInput.webhook_secret)
      ? encryptHybridSecret(String(connInput.webhook_secret).trim())
      : existingConn?.webhook_secret_encrypted || "";

    const nextAccessTokenEnc = connInput.clear_access_token
      ? ""
      : !isPlaceholderMask(connInput.access_token)
      ? encryptHybridSecret(String(connInput.access_token).trim())
      : existingConn?.access_token_encrypted || "";

    db.transaction(() => {
      db.prepare(
        `UPDATE esaalat_connections SET
          account_identifier = COALESCE(?, account_identifier),
          client_id = COALESCE(?, client_id),
          client_secret_encrypted = ?,
          publishable_key = COALESCE(?, publishable_key),
          webhook_secret_encrypted = ?,
          access_token_encrypted = ?,
          auth_mode = COALESCE(?, auth_mode),
          base_url = COALESCE(?, base_url),
          updated_at = datetime('now', 'localtime')
         WHERE user_id = ?`
      ).run(
        connInput.account_identifier !== undefined ? String(connInput.account_identifier).trim() : null,
        connInput.client_id !== undefined ? String(connInput.client_id).trim() : null,
        nextClientSecretEnc,
        connInput.publishable_key !== undefined ? String(connInput.publishable_key).trim() : null,
        nextWebhookSecretEnc,
        nextAccessTokenEnc,
        connInput.auth_mode !== undefined ? String(connInput.auth_mode).trim() : null,
        connInput.base_url !== undefined ? String(connInput.base_url).trim() : null,
        ownerId
      );

      const supportedCurrenciesStr = Array.isArray(setInput.supported_currencies)
        ? JSON.stringify(setInput.supported_currencies)
        : null;
      const settingsJsonStr =
        setInput.settings_json && typeof setInput.settings_json === "object"
          ? JSON.stringify(setInput.settings_json)
          : null;

      db.prepare(
        `UPDATE esaalat_settings SET
          is_enabled = COALESCE(?, is_enabled),
          default_account_id = COALESCE(?, default_account_id),
          auto_verification = COALESCE(?, auto_verification),
          payment_success_notification = COALESCE(?, payment_success_notification),
          custom_display_name = COALESCE(?, custom_display_name),
          supported_currencies = COALESCE(?, supported_currencies),
          min_amount = COALESCE(?, min_amount),
          max_amount = COALESCE(?, max_amount),
          presentation_mode = COALESCE(?, presentation_mode),
          show_testing_wallet = COALESCE(?, show_testing_wallet),
          settings_json = COALESCE(?, settings_json),
          updated_at = datetime('now', 'localtime')
         WHERE user_id = ?`
      ).run(
        setInput.is_enabled !== undefined ? (setInput.is_enabled ? 1 : 0) : null,
        setInput.default_account_id !== undefined ? String(setInput.default_account_id) : null,
        setInput.auto_verification !== undefined ? (setInput.auto_verification ? 1 : 0) : null,
        setInput.payment_success_notification !== undefined ? (setInput.payment_success_notification ? 1 : 0) : null,
        setInput.custom_display_name !== undefined ? String(setInput.custom_display_name).trim() : null,
        supportedCurrenciesStr,
        setInput.min_amount !== undefined ? Number(setInput.min_amount || 0) : null,
        setInput.max_amount !== undefined ? Number(setInput.max_amount || 0) : null,
        setInput.presentation_mode !== undefined ? String(setInput.presentation_mode).trim() : null,
        setInput.show_testing_wallet !== undefined ? (setInput.show_testing_wallet ? 1 : 0) : null,
        settingsJsonStr,
        ownerId
      );
    })();

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: "تحديث إعدادات ومفاتيح بوابة الدفع الإلكتروني (Esaalat)",
      actionType: "update",
      entityType: "esaalat_settings",
      entityId: ownerId,
      module: "website",
      newData: {
        is_enabled: setInput.is_enabled,
        presentation_mode: setInput.presentation_mode,
        show_testing_wallet: setInput.show_testing_wallet,
        account_identifier: connInput.account_identifier,
        base_url: connInput.base_url,
      },
    });

    const updatedSettings = db.prepare("SELECT * FROM esaalat_settings WHERE user_id = ?").get(ownerId) as any;
    const updatedConn = db.prepare("SELECT * FROM esaalat_connections WHERE user_id = ?").get(ownerId) as any;

    res.json({
      success: true,
      settings: {
        ...updatedSettings,
        is_enabled: Number(updatedSettings?.is_enabled || 0) === 1,
        auto_verification: Number(updatedSettings?.auto_verification ?? 1) === 1,
        payment_success_notification: Number(updatedSettings?.payment_success_notification ?? 1) === 1,
        show_testing_wallet: Number(updatedSettings?.show_testing_wallet || 0) === 1,
        supported_currencies: parseJsonSafe<string[]>(updatedSettings?.supported_currencies, ["YER", "SAR"]),
        settings_json: parseJsonSafe<Record<string, any>>(updatedSettings?.settings_json, {}),
      },
      connection: sanitizeConnection(updatedConn),
    });
  } catch (err: any) {
    if (handleBranchAccessError(res, err)) return;
    res.status(500).json({ error: err?.message || "تعذر حفظ إعدادات Esaalat" });
  }
});

// 7. Admin Test Esaalat Gateway Connection
router.post("/admin/esaalat/test-connection", async (req, res) => {
  const user = requireEsaalatAdmin(req, res);
  if (!user) return;
  const started = Date.now();
  try {
    const ownerId = getGatewayOwnerId();
    ensureEsaalatRows(ownerId);
    const conn = db.prepare("SELECT * FROM esaalat_connections WHERE user_id = ?").get(ownerId) as any;
    const settings = db.prepare("SELECT * FROM esaalat_settings WHERE user_id = ?").get(ownerId) as any;

    const decryptedSecret = decryptHybridSecret(conn?.client_secret_encrypted);
    const decryptedToken = decryptHybridSecret(conn?.access_token_encrypted);

    if (Number(settings?.show_testing_wallet || 0) === 1 && (!conn?.client_id || !decryptedSecret)) {
      db.prepare(
        `UPDATE esaalat_connections
         SET connection_status = 'sandbox', last_error = '', last_tested_at = datetime('now', 'localtime'), connected_at = COALESCE(connected_at, datetime('now', 'localtime'))
         WHERE user_id = ?`
      ).run(ownerId);
      res.json({
        success: true,
        connected: true,
        status: "sandbox",
        latencyMs: Date.now() - started,
        message: "البوابة جاهزة في وضع الاختبار التجريبي (Sandbox Signed Mode)",
      });
      return;
    }

    if (!conn?.client_id || (!decryptedSecret && !decryptedToken)) {
      db.prepare(
        `UPDATE esaalat_connections
         SET connection_status = 'disconnected', last_error = ?, last_tested_at = datetime('now', 'localtime')
         WHERE user_id = ?`
      ).run("بيانات الربط (Client ID / Secret) غير مكتملة", ownerId);
      res.status(400).json({
        success: false,
        connected: false,
        status: "disconnected",
        message: "يرجى إدخال معرف العميل (Client ID) والمفتاح السري (Client Secret) أو تفعيل وضع الاختبار التجريبي",
      });
      return;
    }

    const baseUrl = String(conn.base_url || "https://api.esaalat.com/api/v1").trim().replace(/\/+$/, "");
    let reachable = false;
    let statusOk = false;
    let gatewayMsg = "";

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Client-Id": String(conn.client_id),
      };
      if (decryptedToken) headers["Authorization"] = `Bearer ${decryptedToken}`;
      else if (decryptedSecret) headers["X-Client-Secret"] = String(decryptedSecret);

      const resp = await fetch(`${baseUrl}/merchant/accounts`, { method: "GET", headers, signal: controller.signal });
      clearTimeout(timeout);
      reachable = true;
      statusOk = resp.ok;
      if (!resp.ok) {
        const errBody: any = await resp.json().catch(() => ({}));
        gatewayMsg = errBody?.message || errBody?.error || `HTTP ${resp.status}`;
      } else {
        gatewayMsg = "تم التحقق من الاتصال بخادم Esaalat بنجاح";
      }
    } catch (netErr: any) {
      reachable = false;
      gatewayMsg = netErr?.message || "تعذر الوصول إلى خادم Esaalat";
    }

    const nextStatus = statusOk ? "connected" : "error";
    db.prepare(
      `UPDATE esaalat_connections
       SET connection_status = ?,
           last_error = ?,
           last_tested_at = datetime('now', 'localtime'),
           connected_at = CASE WHEN ? = 'connected' THEN datetime('now', 'localtime') ELSE connected_at END
       WHERE user_id = ?`
    ).run(nextStatus, statusOk ? "" : gatewayMsg, nextStatus, ownerId);

    res.status(statusOk ? 200 : 400).json({
      success: statusOk,
      connected: statusOk,
      reachable,
      status: nextStatus,
      latencyMs: Date.now() - started,
      message: gatewayMsg,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "فشل اختبار الاتصال ببوابة Esaalat" });
  }
});

// 8. Admin List Esaalat Transactions & Verification Logs
router.get("/admin/esaalat/transactions", (req, res) => {
  const user = requireEsaalatAdmin(req, res);
  if (!user) return;
  try {
    const ownerId = getGatewayOwnerId();
    const statusFilter = String(req.query?.status || "").trim();
    const search = String(req.query?.search || "").trim();

    let sql = `
      SELECT t.*, b.booking_ref, b.customer_name, b.customer_phone, b.service_title
      FROM esaalat_transactions t
      LEFT JOIN website_online_bookings b ON b.id = t.order_id AND t.order_type = 'website_booking'
      WHERE t.user_id = ?
    `;
    const params: any[] = [ownerId];

    if (statusFilter && statusFilter !== "all") {
      sql += " AND t.payment_status = ?";
      params.push(statusFilter);
    }
    if (search) {
      sql += " AND (t.external_order_id LIKE ? OR t.transaction_reference LIKE ? OR b.booking_ref LIKE ? OR b.customer_name LIKE ?)";
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    sql += " ORDER BY t.id DESC LIMIT 100";

    const transactions = db.prepare(sql).all(...params);
    const logs = db
      .prepare("SELECT * FROM esaalat_verification_logs WHERE user_id = ? ORDER BY id DESC LIMIT 100")
      .all(ownerId);

    res.json({ transactions, logs });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "تعذر جلب سجل عمليات Esaalat" });
  }
});

// 9. Admin Manage Esaalat Sub-Accounts (Wallets / Banks)
router.post("/admin/esaalat/accounts", (req, res) => {
  const user = requireEsaalatAdmin(req, res);
  if (!user) return;
  try {
    const ownerId = getGatewayOwnerId();
    ensureEsaalatRows(ownerId);

    const {
      esaalat_account_id,
      account_name,
      service_name,
      account_type = "wallet",
      account_number = "",
      currency = "YER",
      is_active = 1,
      is_default = 0,
    } = req.body || {};

    if (!account_name || !service_name) {
      res.status(400).json({ error: "اسم الحساب واسم الخدمة/المحفظة مطلوبان" });
      return;
    }

    const cleanExtId = String(
      esaalat_account_id || `ACC-${crypto.randomBytes(3).toString("hex").toUpperCase()}`
    ).trim();

    db.transaction(() => {
      if (is_default) {
        db.prepare("UPDATE esaalat_accounts SET is_default = 0 WHERE user_id = ?").run(ownerId);
      }
      db.prepare(
        `INSERT INTO esaalat_accounts (
          user_id, esaalat_account_id, account_name, service_name, account_type,
          account_number, currency, is_active, is_default, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
        ON CONFLICT(user_id, esaalat_account_id) DO UPDATE SET
          account_name = excluded.account_name,
          service_name = excluded.service_name,
          account_type = excluded.account_type,
          account_number = excluded.account_number,
          currency = excluded.currency,
          is_active = excluded.is_active,
          is_default = excluded.is_default,
          synced_at = datetime('now', 'localtime')`
      ).run(
        ownerId,
        cleanExtId,
        String(account_name).trim(),
        String(service_name).trim(),
        String(account_type).trim(),
        String(account_number).trim(),
        String(currency).trim().toUpperCase(),
        is_active ? 1 : 0,
        is_default ? 1 : 0
      );

      if (is_default) {
        db.prepare("UPDATE esaalat_settings SET default_account_id = ? WHERE user_id = ?").run(cleanExtId, ownerId);
      }
    })();

    const created = db
      .prepare("SELECT * FROM esaalat_accounts WHERE user_id = ? AND esaalat_account_id = ?")
      .get(ownerId, cleanExtId);

    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `إضافة/تحديث حساب دفع Esaalat: ${account_name}`,
      actionType: "create",
      entityType: "esaalat_accounts",
      entityId: Number((created as any)?.id || 0),
      module: "website",
      newData: created,
    });

    res.status(201).json(created);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "تعذر حفظ حساب Esaalat" });
  }
});

router.delete("/admin/esaalat/accounts/:id", (req, res) => {
  const user = requireEsaalatAdmin(req, res);
  if (!user) return;
  try {
    const ownerId = getGatewayOwnerId();
    const id = Number(req.params.id);
    const existing = db
      .prepare("SELECT * FROM esaalat_accounts WHERE id = ? AND user_id = ?")
      .get(id, ownerId) as any;

    if (!existing) {
      res.status(404).json({ error: "حساب الدفع غير موجود" });
      return;
    }

    db.prepare("DELETE FROM esaalat_accounts WHERE id = ? AND user_id = ?").run(id, ownerId);
    recordAuditLog({
      userId: user.id,
      userName: user.name,
      action: `حذف حساب دفع Esaalat: ${existing.account_name}`,
      actionType: "delete",
      entityType: "esaalat_accounts",
      entityId: id,
      module: "website",
      oldData: existing,
    });

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "تعذر حذف حساب Esaalat" });
  }
});

export default router;
