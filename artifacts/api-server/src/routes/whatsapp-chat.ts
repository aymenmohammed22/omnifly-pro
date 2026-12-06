import { Router, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import {
  db,
  masterDb,
  registerTenantSchemaInitializer,
  ensureTravelEmbassiesTable,
} from "../lib/sqlite";
import { ensureSyncMetadataAndTriggers } from "../lib/hybrid-sync-schema";
import { getUploadsRootPath } from "../lib/db-paths";
import { getAuthUser } from "./auth";
import {
  dispatchViaActiveGateways,
  get4WhatsAppDispatchMode,
  getRequestOrigin,
} from "./travel-notifications";

const router = Router();

export type WhatsAppContactType = "embassy" | "supplier" | "customer" | "passenger" | "other";

export function initWhatsAppChatSchema(): void {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS whatsapp_chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone_normalized TEXT NOT NULL,
        contact_name TEXT,
        contact_type TEXT NOT NULL DEFAULT 'other',
        contact_ref_id INTEGER,
        direction TEXT NOT NULL DEFAULT 'outbound',
        message_type TEXT NOT NULL DEFAULT 'text',
        body TEXT NOT NULL,
        media_url TEXT,
        media_name TEXT,
        status TEXT NOT NULL DEFAULT 'sent',
        gateway TEXT,
        external_message_id TEXT,
        is_read INTEGER NOT NULL DEFAULT 1,
        entity_type TEXT,
        entity_id INTEGER,
        sent_by TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE INDEX IF NOT EXISTS idx_wa_chat_phone ON whatsapp_chat_messages(phone_normalized, id);
      CREATE INDEX IF NOT EXISTS idx_wa_chat_unread ON whatsapp_chat_messages(direction, is_read, contact_type);
      CREATE INDEX IF NOT EXISTS idx_wa_chat_ext ON whatsapp_chat_messages(external_message_id);
    `);
  } catch (err) {
    console.warn("initWhatsAppChatSchema warning:", err);
  }
}

initWhatsAppChatSchema();
try {
  ensureSyncMetadataAndTriggers(masterDb, 1, false);
} catch {}
registerTenantSchemaInitializer(initWhatsAppChatSchema);

export function normalizeChatPhone(raw?: string | null): string {
  const digits = String(raw || "")
    .replace(/@c\.us|@s\.whatsapp\.net|@g\.us/gi, "")
    .replace(/\D/g, "")
    .replace(/^00+/, "");
  return digits;
}

function phoneTail8(digits: string): string {
  return digits.length >= 8 ? digits.slice(-8) : digits;
}

export function classifyPhoneContact(rawPhone: string): {
  phoneNormalized: string;
  contactType: WhatsAppContactType;
  contactName: string;
  contactRefId: number | null;
} {
  const clean = normalizeChatPhone(rawPhone);
  const tail = phoneTail8(clean);
  if (!tail || tail.length < 6) {
    return {
      phoneNormalized: clean || String(rawPhone || ""),
      contactType: "other",
      contactName: String(rawPhone || "جهة اتصال"),
      contactRefId: null,
    };
  }

  const pattern = `%${tail}`;

  try {
    ensureTravelEmbassiesTable();
    const emb = db
      .prepare(
        `SELECT id, name, country FROM travel_embassies
         WHERE REPLACE(REPLACE(COALESCE(whatsapp_number, ''), '+', ''), ' ', '') LIKE ?
            OR REPLACE(REPLACE(COALESCE(phone, ''), '+', ''), ' ', '') LIKE ?
         LIMIT 1`
      )
      .get(pattern, pattern) as any;
    if (emb) {
      return {
        phoneNormalized: clean,
        contactType: "embassy",
        contactName: emb.name || `سفارة ${emb.country || ""}`,
        contactRefId: Number(emb.id),
      };
    }
  } catch {}

  try {
    const off = db
      .prepare(
        `SELECT id, name FROM travel_partner_offices
         WHERE REPLACE(REPLACE(COALESCE(whatsapp_number, ''), '+', ''), ' ', '') LIKE ?
            OR REPLACE(REPLACE(COALESCE(phone, ''), '+', ''), ' ', '') LIKE ?
         LIMIT 1`
      )
      .get(pattern, pattern) as any;
    if (off) {
      return {
        phoneNormalized: clean,
        contactType: "supplier",
        contactName: off.name,
        contactRefId: Number(off.id),
      };
    }
  } catch {}

  try {
    const tSupp = db
      .prepare(
        `SELECT id, name_ar, name_en FROM travel_suppliers
         WHERE REPLACE(REPLACE(COALESCE(phone, ''), '+', ''), ' ', '') LIKE ?
         LIMIT 1`
      )
      .get(pattern) as any;
    if (tSupp) {
      return {
        phoneNormalized: clean,
        contactType: "supplier",
        contactName: tSupp.name_ar || tSupp.name_en || "مورد سياحي",
        contactRefId: Number(tSupp.id),
      };
    }
  } catch {}

  try {
    const supp = db
      .prepare(
        `SELECT id, name FROM suppliers
         WHERE REPLACE(REPLACE(COALESCE(phone, ''), '+', ''), ' ', '') LIKE ?
         LIMIT 1`
      )
      .get(pattern) as any;
    if (supp) {
      return {
        phoneNormalized: clean,
        contactType: "supplier",
        contactName: supp.name || "مورد",
        contactRefId: Number(supp.id),
      };
    }
  } catch {}

  try {
    const cust = db
      .prepare(
        `SELECT id, name FROM customers
         WHERE REPLACE(REPLACE(COALESCE(phone, ''), '+', ''), ' ', '') LIKE ?
         LIMIT 1`
      )
      .get(pattern) as any;
    if (cust) {
      return {
        phoneNormalized: clean,
        contactType: "customer",
        contactName: cust.name || "عميل",
        contactRefId: Number(cust.id),
      };
    }
  } catch {}

  try {
    const pax = db
      .prepare(
        `SELECT id, name_ar, name_en FROM travel_passengers
         WHERE REPLACE(REPLACE(COALESCE(phone, ''), '+', ''), ' ', '') LIKE ?
         LIMIT 1`
      )
      .get(pattern) as any;
    if (pax) {
      return {
        phoneNormalized: clean,
        contactType: "passenger",
        contactName: pax.name_ar || pax.name_en || "مسافر",
        contactRefId: Number(pax.id),
      };
    }
  } catch {}

  return {
    phoneNormalized: clean,
    contactType: "other",
    contactName: clean,
    contactRefId: null,
  };
}

export function recordWhatsAppChatMessage(params: {
  phone: string;
  contactName?: string | null;
  contactType?: WhatsAppContactType;
  contactRefId?: number | null;
  direction: "inbound" | "outbound";
  messageType?: "text" | "document" | "image";
  body: string;
  mediaUrl?: string | null;
  mediaName?: string | null;
  status?: "sent" | "delivered" | "pending_manual" | "failed" | "received";
  gateway?: string | null;
  externalMessageId?: string | null;
  isRead?: boolean;
  entityType?: string | null;
  entityId?: number | null;
  sentBy?: string | null;
}): number {
  initWhatsAppChatSchema();
  const cleanPhone = normalizeChatPhone(params.phone);
  if (!cleanPhone) return 0;

  if (params.externalMessageId) {
    const dup = db
      .prepare("SELECT id FROM whatsapp_chat_messages WHERE external_message_id = ?")
      .get(params.externalMessageId) as { id?: number } | undefined;
    if (dup?.id) return dup.id;
  }

  const classified =
    !params.contactType || !params.contactName
      ? classifyPhoneContact(cleanPhone)
      : {
          phoneNormalized: cleanPhone,
          contactType: params.contactType,
          contactName: params.contactName,
          contactRefId: params.contactRefId ?? null,
        };

  const finalType: WhatsAppContactType = params.contactType || classified.contactType;
  const finalName =
    (params.contactName && params.contactName.trim()) || classified.contactName || cleanPhone;
  const finalRefId = params.contactRefId ?? classified.contactRefId;
  const isRead = params.isRead !== undefined ? (params.isRead ? 1 : 0) : params.direction === "inbound" ? 0 : 1;

  const ins = db
    .prepare(
      `INSERT INTO whatsapp_chat_messages (
        phone_normalized, contact_name, contact_type, contact_ref_id,
        direction, message_type, body, media_url, media_name, status,
        gateway, external_message_id, is_read, entity_type, entity_id, sent_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      cleanPhone,
      finalName,
      finalType,
      finalRefId,
      params.direction,
      params.messageType || "text",
      params.body || "",
      params.mediaUrl || null,
      params.mediaName || null,
      params.status || (params.direction === "inbound" ? "received" : "sent"),
      params.gateway || "4WhatsApp Gateway",
      params.externalMessageId || null,
      isRead,
      params.entityType || null,
      params.entityId ?? null,
      params.sentBy || null
    );

  return Number(ins.lastInsertRowid);
}

export function seedInitialWhatsAppMessagesIfEmpty(): void {
  // No fake or demo WhatsApp messages are seeded on startup
}

// Background scheduler: automatically polls 4WhatsApp every 20 seconds for incoming messages
let fourWaSyncInterval: NodeJS.Timeout | null = null;
if (!fourWaSyncInterval) {
  fourWaSyncInterval = setInterval(async () => {
    try {
      const cfg = db.prepare("SELECT * FROM travel_4whatsapp_config WHERE id = 1").get() as any;
      if (!cfg || !cfg.is_authenticated || !cfg.phone_number || !cfg.password) return;

      const base = String(cfg.api_endpoint || "https://api2.4whatsapp.com/api/Agent_Client_")
        .trim()
        .replace(/\/+$/, "")
        .replace(/Agent_Client_$/i, "");
      const sender = String(cfg.phone_number || "").replace(/\D/g, "");
      const token = encodeURIComponent(String(cfg.password || "").trim());

      const url = `${base}Agent_Client_GetMessages?phones=${encodeURIComponent(sender)}&token=${token}&limit=20`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const r = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) return;

      const json = await r.json().catch(() => null);
      const list: any[] = Array.isArray(json)
        ? json
        : Array.isArray(json?.messages)
          ? json.messages
          : Array.isArray(json?.data)
            ? json.data
            : [];

      for (const msg of list) {
        if (msg?.fromMe) continue;
        const clean = normalizeChatPhone(msg?.from || msg?.sender || msg?.phone || msg?.chatId);
        const body = String(msg?.body || msg?.text || msg?.message || "").trim();
        if (!clean || !body) continue;
        recordWhatsAppChatMessage({
          phone: clean,
          contactName: msg?.pushName || msg?.senderName || undefined,
          direction: "inbound",
          body,
          status: "received",
          gateway: "4WhatsApp AutoSync",
          externalMessageId: msg?.id ? String(msg.id) : null,
          isRead: false,
        });
      }
    } catch {}
  }, 20000);
  fourWaSyncInterval.unref?.();
}

function saveAttachmentIfPresent(
  req: Request,
  file_base64?: string,
  file_name?: string
): { localSavedPath: string | null; publicSavedUrl: string | null } {
  if (!file_base64) return { localSavedPath: null, publicSavedUrl: null };
  const dir = path.join(getUploadsRootPath(), "whatsapp_attachments");
  try {
    fs.mkdirSync(dir, { recursive: true });
    const cleanBase64 = String(file_base64).replace(/^data:[^;]+;base64,/, "");
    const rawName = file_name || "attachment.pdf";
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const diskFileName = `${Date.now()}_${safeName}`;
    const localSavedPath = path.join(dir, diskFileName);
    fs.writeFileSync(localSavedPath, Buffer.from(cleanBase64, "base64"));
    const origin = getRequestOrigin(req);
    return {
      localSavedPath,
      publicSavedUrl: `${origin}/uploads/whatsapp_attachments/${diskFileName}`,
    };
  } catch {
    return { localSavedPath: null, publicSavedUrl: null };
  }
}

// 1. Conversations list (grouped threads + directory quick-contacts for embassies & suppliers)
router.get("/whatsapp/chat/conversations", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initWhatsAppChatSchema();

  const category = String(req.query.category || "all");
  const search = String(req.query.search || "").trim().toLowerCase();

  const rows = db
    .prepare("SELECT * FROM whatsapp_chat_messages ORDER BY id DESC LIMIT 2000")
    .all() as any[];

  const convMap = new Map<
    string,
    {
      phone: string;
      tail: string;
      contact_name: string;
      contact_type: WhatsAppContactType;
      contact_ref_id: number | null;
      last_message: string;
      last_direction: string;
      last_status: string;
      last_at: string;
      unread_count: number;
      pending_manual_count: number;
      total_messages: number;
    }
  >();

  for (const r of rows) {
    const clean = normalizeChatPhone(r.phone_normalized);
    if (!clean) continue;
    const key = phoneTail8(clean) || clean;
    const existing = convMap.get(key);
    if (!existing) {
      const classified =
        !r.contact_type || r.contact_type === "other" ? classifyPhoneContact(clean) : null;
      convMap.set(key, {
        phone: clean,
        tail: key,
        contact_name: classified ? classified.contactName : r.contact_name || clean,
        contact_type: (classified ? classified.contactType : r.contact_type) as WhatsAppContactType,
        contact_ref_id: classified ? classified.contactRefId : r.contact_ref_id ?? null,
        last_message: r.body || (r.media_name ? `مرفق: ${r.media_name}` : ""),
        last_direction: r.direction,
        last_status: r.status,
        last_at: r.created_at,
        unread_count: r.direction === "inbound" && Number(r.is_read) === 0 ? 1 : 0,
        pending_manual_count: r.status === "pending_manual" ? 1 : 0,
        total_messages: 1,
      });
    } else {
      existing.total_messages++;
      if (r.direction === "inbound" && Number(r.is_read) === 0) existing.unread_count++;
      if (r.status === "pending_manual") existing.pending_manual_count++;
    }
  }

  // Merge directory entries (Embassies + Partner Offices + Suppliers) so user can chat directly even before 1st message
  const addDirectoryEntry = (
    rawPhone: string | null | undefined,
    name: string,
    type: WhatsAppContactType,
    refId: number
  ) => {
    const clean = normalizeChatPhone(rawPhone);
    if (!clean || clean.length < 7) return;
    const key = phoneTail8(clean);
    if (!convMap.has(key)) {
      convMap.set(key, {
        phone: clean,
        tail: key,
        contact_name: name,
        contact_type: type,
        contact_ref_id: refId,
        last_message: "اضغط لبدء محادثة واتساب مباشرة",
        last_direction: "none",
        last_status: "ready",
        last_at: "",
        unread_count: 0,
        pending_manual_count: 0,
        total_messages: 0,
      });
    }
  };

  try {
    ensureTravelEmbassiesTable();
    const embassies = db.prepare("SELECT id, name, whatsapp_number, phone FROM travel_embassies WHERE active = 1").all() as any[];
    for (const e of embassies) addDirectoryEntry(e.whatsapp_number || e.phone, e.name, "embassy", Number(e.id));
  } catch {}

  try {
    const offices = db.prepare("SELECT id, name, whatsapp_number, phone FROM travel_partner_offices WHERE active = 1").all() as any[];
    for (const o of offices) addDirectoryEntry(o.whatsapp_number || o.phone, o.name, "supplier", Number(o.id));
  } catch {}

  try {
    const supps = db.prepare("SELECT id, name_ar, name_en, phone FROM travel_suppliers").all() as any[];
    for (const s of supps) addDirectoryEntry(s.phone, s.name_ar || s.name_en, "supplier", Number(s.id));
  } catch {}

  let list = Array.from(convMap.values()).sort((a, b) => {
    if (a.unread_count !== b.unread_count) return b.unread_count - a.unread_count;
    if (a.pending_manual_count !== b.pending_manual_count) return b.pending_manual_count - a.pending_manual_count;
    if (a.last_at && !b.last_at) return -1;
    if (!a.last_at && b.last_at) return 1;
    return String(b.last_at || "").localeCompare(String(a.last_at || ""));
  });

  const counts = {
    all: list.length,
    embassy: list.filter((c) => c.contact_type === "embassy").length,
    supplier: list.filter((c) => c.contact_type === "supplier").length,
    customer: list.filter((c) => c.contact_type === "customer").length,
    passenger: list.filter((c) => c.contact_type === "passenger").length,
    pending: list.filter((c) => c.pending_manual_count > 0).length,
    unreadTotal: list.reduce((sum, c) => sum + c.unread_count, 0),
    pendingTotal: list.reduce((sum, c) => sum + c.pending_manual_count, 0),
  };

  if (category === "pending") {
    list = list.filter((c) => c.pending_manual_count > 0);
  } else if (category !== "all") {
    list = list.filter((c) => c.contact_type === category);
  }

  if (search) {
    list = list.filter(
      (c) =>
        c.contact_name.toLowerCase().includes(search) ||
        c.phone.toLowerCase().includes(search) ||
        c.last_message.toLowerCase().includes(search)
    );
  }

  res.json({
    conversations: list,
    counts,
    dispatchMode: get4WhatsAppDispatchMode(),
  });
});

// 2. Get messages for a phone conversation & mark inbound unread as read
router.get("/whatsapp/chat/messages/:phone", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initWhatsAppChatSchema();

  const clean = normalizeChatPhone(req.params.phone);
  if (!clean) return res.status(400).json({ error: "رقم الهاتف غير صالح" });

  const tail = phoneTail8(clean);
  const pattern = `%${tail}`;

  db.prepare(
    `UPDATE whatsapp_chat_messages
     SET is_read = 1
     WHERE direction = 'inbound' AND is_read = 0 AND (phone_normalized = ? OR phone_normalized LIKE ?)`
  ).run(clean, pattern);

  const messages = db
    .prepare(
      `SELECT * FROM whatsapp_chat_messages
       WHERE phone_normalized = ? OR phone_normalized LIKE ?
       ORDER BY id ASC LIMIT 500`
    )
    .all(clean, pattern) as any[];

  const contact = classifyPhoneContact(clean);
  res.json({
    phone: clean,
    contact,
    messages,
    dispatchMode: get4WhatsAppDispatchMode(),
  });
});

// 3. Mark inbound chat messages read
router.post("/whatsapp/chat/mark-read", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initWhatsAppChatSchema();

  const { message_id, phone, all } = req.body || {};
  if (all) {
    db.prepare("UPDATE whatsapp_chat_messages SET is_read = 1 WHERE direction = 'inbound' AND is_read = 0").run();
  } else if (message_id) {
    db.prepare("UPDATE whatsapp_chat_messages SET is_read = 1 WHERE id = ?").run(Number(message_id));
  } else if (phone) {
    const clean = normalizeChatPhone(phone);
    const tail = phoneTail8(clean);
    db.prepare(
      "UPDATE whatsapp_chat_messages SET is_read = 1 WHERE direction = 'inbound' AND (phone_normalized = ? OR phone_normalized LIKE ?)"
    ).run(clean, `%${tail}`);
  }
  res.json({ ok: true });
});

// 4. Send message from in-app WhatsApp chat (or queue if dispatch_mode='manual' and auto)
router.post("/whatsapp/chat/send", async (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initWhatsAppChatSchema();

  const {
    phone,
    contact_name,
    contact_type,
    message_body,
    file_base64,
    file_name,
    file_type,
    entity_type,
    entity_id,
    force_send = true,
  } = req.body || {};

  const clean = normalizeChatPhone(phone);
  if (!clean) return res.status(400).json({ error: "رقم الهاتف مطلوب وصالح" });
  if (!message_body && !file_base64) {
    return res.status(400).json({ error: "يرجى كتابة نص الرسالة أو إرفاق ملف" });
  }

  const { localSavedPath, publicSavedUrl } = saveAttachmentIfPresent(req, file_base64, file_name);
  const isImg = Boolean(file_type?.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file_name || ""));
  const msgType = file_base64 ? (isImg ? "image" : "document") : "text";
  const bodyText = String(message_body || (file_name ? `مرفق: ${file_name}` : "")).trim();

  const dispatchMode = get4WhatsAppDispatchMode();
  if (dispatchMode === "manual" && !force_send) {
    const id = recordWhatsAppChatMessage({
      phone: clean,
      contactName: contact_name,
      contactType: contact_type,
      direction: "outbound",
      messageType: msgType,
      body: bodyText,
      mediaUrl: publicSavedUrl,
      mediaName: file_name || null,
      status: "pending_manual",
      gateway: "4WhatsApp Gateway (Manual Queue)",
      entityType: entity_type || null,
      entityId: entity_id ? Number(entity_id) : null,
      sentBy: user.name || user.username,
    });
    return res.json({
      ok: true,
      queued: true,
      status: "pending_manual",
      messageId: id,
    });
  }

  const gwRes = await dispatchViaActiveGateways(
    clean,
    bodyText,
    publicSavedUrl || undefined,
    file_name || undefined,
    localSavedPath || undefined
  );

  const status = gwRes.dispatched ? "delivered" : "failed";
  const id = recordWhatsAppChatMessage({
    phone: clean,
    contactName: contact_name,
    contactType: contact_type,
    direction: "outbound",
    messageType: msgType,
    body: bodyText,
    mediaUrl: publicSavedUrl,
    mediaName: file_name || null,
    status,
    gateway: gwRes.gateway || "4WhatsApp Gateway",
    entityType: entity_type || null,
    entityId: entity_id ? Number(entity_id) : null,
    sentBy: user.name || user.username,
  });

  try {
    db.prepare(
      `INSERT INTO travel_notification_logs (
        channel, recipient_phone, recipient_name, template_code, message_body,
        status, document_url, error_message, sent_by, content_type
      ) VALUES ('whatsapp', ?, ?, 'WHATSAPP_INAPP_CHAT', ?, ?, ?, ?, ?, ?)`
    ).run(
      clean,
      contact_name || clean,
      bodyText,
      gwRes.dispatched ? "delivered" : "failed",
      publicSavedUrl || null,
      gwRes.dispatched ? null : gwRes.error || "بوابة 4WhatsApp غير متصلة",
      user.name || user.username,
      file_base64 ? "text_and_pdf" : "text"
    );
  } catch {}

  res.json({
    ok: true,
    dispatched: Boolean(gwRes.dispatched),
    status,
    gateway: gwRes.gateway,
    error: gwRes.dispatched ? null : gwRes.error || null,
    messageId: id,
    directWhatsappWebUrl: `https://web.whatsapp.com/send?phone=${clean}&text=${encodeURIComponent(bodyText)}`,
  });
});

// 5. Manually dispatch a queued pending_manual message
router.post("/whatsapp/chat/send-pending/:id", async (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initWhatsAppChatSchema();

  const msg = db.prepare("SELECT * FROM whatsapp_chat_messages WHERE id = ?").get(req.params.id) as any;
  if (!msg) return res.status(404).json({ error: "الرسالة غير موجودة" });

  const gwRes = await dispatchViaActiveGateways(
    msg.phone_normalized,
    msg.body,
    msg.media_url || undefined,
    msg.media_name || undefined
  );
  const nextStatus = gwRes.dispatched ? "delivered" : "failed";
  db.prepare(
    "UPDATE whatsapp_chat_messages SET status = ?, gateway = ?, sent_by = ? WHERE id = ?"
  ).run(nextStatus, gwRes.gateway || "4WhatsApp Gateway", user.name || user.username, msg.id);

  res.json({
    ok: true,
    dispatched: Boolean(gwRes.dispatched),
    status: nextStatus,
    error: gwRes.dispatched ? null : gwRes.error || null,
  });
});

// 6. Authenticated inbound message log / simulation for Embassy & Supplier replies
router.post("/whatsapp/chat/receive-inbound", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initWhatsAppChatSchema();

  const { phone, contact_name, contact_type, message_body, external_message_id } = req.body || {};
  const clean = normalizeChatPhone(phone);
  if (!clean || !message_body) {
    return res.status(400).json({ error: "رقم الهاتف ونص الرسالة مطلوبان" });
  }

  const id = recordWhatsAppChatMessage({
    phone: clean,
    contactName: contact_name,
    contactType: contact_type,
    direction: "inbound",
    body: String(message_body).trim(),
    status: "received",
    gateway: "4WhatsApp Inbound",
    externalMessageId: external_message_id || null,
    isRead: false,
  });

  res.status(201).json({
    ok: true,
    id,
    contact: classifyPhoneContact(clean),
  });
});

// 7. Webhook endpoint for 4WhatsApp / WhatsApp Cloud inbound callbacks
router.post("/whatsapp/webhook/4whatsapp", (req: Request, res: Response) => {
  initWhatsAppChatSchema();

  // Verify webhook secret when Meta webhook_verify_token or 4WhatsApp company_code is configured
  const providedSecret = String(
    req.headers["x-webhook-secret"] || req.headers["x-4whatsapp-token"] || req.query.secret || req.query.token || ""
  ).trim();
  try {
    const fourWa = db.prepare("SELECT company_code FROM travel_4whatsapp_config WHERE id = 1").get() as any;
    const expectedCode = String(fourWa?.company_code || "").trim();
    const metaRow = db.prepare("SELECT webhook_verify_token FROM travel_meta_embedded_signup WHERE id = 1").get() as any;
    const expectedMetaToken = String(metaRow?.webhook_verify_token || "").trim();
    const envSecret = String(process.env.WHATSAPP_WEBHOOK_SECRET || "").trim();
    const configuredSecrets = [expectedCode, expectedMetaToken, envSecret].filter(Boolean);
    if (configuredSecrets.length > 0 && (!providedSecret || !configuredSecrets.includes(providedSecret))) {
      return res.status(403).json({ error: "رمز تحقق Webhook غير صالح" });
    }
  } catch {}

  const payload = req.body || {};
  const candidates: any[] = Array.isArray(payload?.messages)
    ? payload.messages
    : Array.isArray(payload?.data)
      ? payload.data
      : [payload];

  let recorded = 0;
  for (const item of candidates) {
    const fromMe = Boolean(item?.fromMe || item?.isFromMe);
    if (fromMe) continue;
    const rawFrom =
      item?.from || item?.sender || item?.phone || item?.author || item?.chatId || item?.recipient || "";
    const clean = normalizeChatPhone(rawFrom);
    const bodyText = String(
      item?.body || item?.text?.body || item?.text || item?.message || item?.caption || ""
    ).trim();
    if (!clean || !bodyText) continue;

    recordWhatsAppChatMessage({
      phone: clean,
      contactName: item?.pushName || item?.senderName || item?.name || undefined,
      direction: "inbound",
      body: bodyText,
      mediaUrl: item?.mediaUrl || item?.url || null,
      mediaName: item?.fileName || item?.filename || null,
      status: "received",
      gateway: "4WhatsApp Webhook",
      externalMessageId: item?.id || item?.messageId || null,
      isRead: false,
    });
    recorded++;
  }

  res.json({ ok: true, recorded });
});

// 8. Safe 4WhatsApp inbound sync poll (does not fail if remote provider doesn't expose pull endpoint)
router.post("/whatsapp/chat/poll-4whatsapp", async (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initWhatsAppChatSchema();

  try {
    const cfg = db.prepare("SELECT * FROM travel_4whatsapp_config WHERE id = 1").get() as any;
    if (!cfg || !cfg.is_authenticated || !cfg.phone_number || !cfg.password) {
      return res.json({
        ok: true,
        polled: false,
        imported: 0,
        note: "بوابة 4WhatsApp غير متصلة حالياً — المحادثات المحلية والتنبيهات الفورية تعمل بشكل طبيعي",
      });
    }

    const base = String(cfg.api_endpoint || "https://api2.4whatsapp.com/api/Agent_Client_")
      .trim()
      .replace(/\/+$/, "")
      .replace(/Agent_Client_$/i, "");
    const sender = String(cfg.phone_number || "").replace(/\D/g, "");
    const token = encodeURIComponent(String(cfg.password || "").trim());

    const probeUrls = [
      `${base}Agent_Client_Messages?phones=${encodeURIComponent(sender)}&token=${token}&limit=30`,
      `${base}Agent_Client_GetMessages?phones=${encodeURIComponent(sender)}&token=${token}&limit=30`,
      `${base}Agent_Client_Inbox?phones=${encodeURIComponent(sender)}&token=${token}&limit=30`,
      `${base}Agent_Client_GetInbox?phones=${encodeURIComponent(sender)}&token=${token}&limit=30`,
      `${base}Agent_Client_GetChats?phones=${encodeURIComponent(sender)}&token=${token}&limit=30`,
    ];

    let imported = 0;
    for (const url of probeUrls) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6000);
        const r = await fetch(url, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!r.ok) continue;
        const json = await r.json().catch(() => null);
        const list: any[] = Array.isArray(json)
          ? json
          : Array.isArray(json?.messages)
            ? json.messages
            : Array.isArray(json?.data)
              ? json.data
              : Array.isArray(json?.inbox)
                ? json.inbox
                : [];
        for (const msg of list) {
          if (msg?.fromMe) continue;
          const clean = normalizeChatPhone(msg?.from || msg?.sender || msg?.phone || msg?.chatId);
          const body = String(msg?.body || msg?.text || msg?.message || "").trim();
          if (!clean || !body) continue;
          recordWhatsAppChatMessage({
            phone: clean,
            contactName: msg?.pushName || msg?.senderName || undefined,
            direction: "inbound",
            body,
            status: "received",
            gateway: "4WhatsApp Sync",
            externalMessageId: msg?.id ? String(msg.id) : null,
            isRead: false,
          });
          imported++;
        }
        if (list.length > 0) break;
      } catch {}
    }

    res.json({ ok: true, polled: true, imported });
  } catch (err: any) {
    res.json({ ok: true, polled: false, imported: 0, note: err?.message });
  }
});

// Simulate inbound message for testing replies from embassies or suppliers
router.post("/whatsapp/chat/simulate-inbound", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });
  initWhatsAppChatSchema();
  const { phone, body, contact_name, contact_type } = req.body;
  if (!phone || !body) {
    return res.status(400).json({ error: "رقم الهاتف ونص الرسالة مطلوبان" });
  }
  const clean = normalizeChatPhone(phone);
  const classified = classifyPhoneContact(clean);
  const finalName = contact_name || classified.contactName || "سفارة / مورد خارجي";
  const finalType = contact_type || classified.contactType || "embassy";

  recordWhatsAppChatMessage({
    phone: clean,
    contactName: finalName,
    contactType: finalType,
    contactRefId: classified.contactRefId,
    direction: "inbound",
    body: String(body),
    status: "received",
    gateway: "محاكاة فورية (4WhatsApp Simulation)",
    isRead: false,
    sentBy: finalName,
  });

  res.json({ ok: true, message: "تم تسجيل وتلقي الرسالة الواردة فورياً" });
});

// 9. Real context data for Embassies, Suppliers, Visas & Custom Text Templates
router.get("/whatsapp/chat/context-data", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  let embassies: any[] = [];
  try {
    ensureTravelEmbassiesTable();
    embassies = db
      .prepare(
        `SELECT id, name, country, city, phone, whatsapp_number, email, official_contact_person
         FROM travel_embassies
         WHERE active = 1
         ORDER BY name ASC`
      )
      .all();
  } catch {}

  let suppliers: any[] = [];
  try {
    const offices = db
      .prepare(
        `SELECT id, name, country, city, phone, whatsapp_number, 'partner_office' as origin_type
         FROM travel_partner_offices
         WHERE active = 1
         ORDER BY name ASC`
      )
      .all();
    const tSupps = db
      .prepare(
        `SELECT id, COALESCE(name_ar, name_en, 'مورد سياحي') as name, '' as country, '' as city, phone, phone as whatsapp_number, 'travel_supplier' as origin_type
         FROM travel_suppliers
         ORDER BY id DESC LIMIT 50`
      )
      .all();
    suppliers = [...offices, ...tSupps];
  } catch {}

  let visaTransactions: any[] = [];
  try {
    visaTransactions = db
      .prepare(
        `SELECT id, visa_number, customer_name, passport_number, visa_type, country, status,
                cost, selling_price, embassy_id, supplier_id, entry_date, created_at
         FROM travel_visas
         WHERE deleted_at IS NULL
         ORDER BY id DESC
         LIMIT 100`
      )
      .all();
  } catch {}

  let customers: any[] = [];
  try {
    customers = db
      .prepare(
        `SELECT id, name, phone, email FROM customers WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 60`
      )
      .all();
  } catch {}

  let passengers: any[] = [];
  try {
    passengers = db
      .prepare(
        `SELECT id, COALESCE(name_ar, name_en, 'مسافر') as name, passport_number, phone
         FROM travel_passengers
         WHERE deleted_at IS NULL
         ORDER BY id DESC LIMIT 60`
      )
      .all();
  } catch {}

  // Structured templates with real placeholder variables
  const templates = [
    {
      category: "embassy",
      name: "🏛️ إشعار إرسال معاملة تأشيرة جديدة للسفارة",
      template:
        "سعادة مسؤولي شؤون التأشيرات والقنصلية في {embassy_name} الموقرين،\nتحية طيبة وبعد،،\nنرفق لسعادتكم بيانات المعاملة رقم {visa_no} الخاصة بالعميل {customer_name} (جواز سفر رقم: {passport_no})، نوع التأشيرة: {visa_type}.\nشاكرين ومقدرين حسن تعاونكم الدائم.\nوكالة أومني فلاي للسفريات والسياحة",
    },
    {
      category: "embassy",
      name: "🏛️ استفسار ومتابعة حالة الجواز والمعاملة",
      template:
        "تحية طيبة سعادة مسؤولي التأشيرات في {embassy_name}،\nنود التكرم بالاستفسار عن التحديث الأخير بشأن المعاملة رقم {visa_no} لحامل الجواز {passport_no} ({customer_name}).\nيرجى موافاتنا بالحالة الحالية أو بأي نواقص إن وجدت.\nمع فائق الشكر والتقدير.",
    },
    {
      category: "supplier",
      name: "🏢 طلب تأكيد وإصدار تأشيرة من المكتب المفوض",
      template:
        "الأخوة الشركاء الكرام في {supplier_name}،\nتحية طيبة،،\nيرجى اعتماد وإصدار المعاملة رقم {visa_no} باسم {customer_name}، نوع التأشيرة {visa_type}. تم استكمال كافة المتطلبات وتأكيد الرصيد.\nخالص التحايا والتقدير.",
    },
    {
      category: "supplier",
      name: "🏢 مطابقة الحسابات وسندات المعاملة",
      template:
        "عناية الإدارة المالية في {supplier_name}،\nالسلام عليكم ورحمة الله،،\nنرجو مراجعة كشف المعاملة رقم {visa_no} الخاصة بالعميل {customer_name} ومطابقة المبلغ المستحق، وتزويدنا بسند الاستلام.\nشاكرين تعاونكم.",
    },
    {
      category: "customer",
      name: "👥 إشعار صدور التأشيرة وجاهزية الاستلام",
      template:
        "عزيزنا العميل {customer_name} المحترم،\nيسعدنا إبلاغكم بصدور تأشيرتكم بنجاح (معاملة رقم {visa_no} - جواز {passport_no})، نوع التأشيرة: {visa_type}.\nيمكنكم الآن استلام المستندات أو تحميلها عبر الرابط.\nسفر ممتع وبالتوفيق، وكالة أومني فلاي ✈️",
    },
    {
      category: "customer",
      name: "👥 تنبيه بنواقص أو متطلبات في السفارة",
      template:
        "مرحباً {customer_name}،\nبشأن معاملتكم رقم {visa_no} لدى {embassy_name}، تفيد السفارة بضرورة استكمال وثيقة إضافية للطلب.\nيرجى التواصل معنا عاجلاً لإتمام الإجراءات دون تأخير.\nشاكرين تفهمكم.",
    },
    {
      category: "passenger",
      name: "✈️ تأكيد حجز السفر وتفاصيل الرحلة للمسافر",
      template:
        "الأخ/الأخت {customer_name}،\nتم تأكيد إجراءات السفر الخاصة بكم (رقم الجواز: {passport_no}). نتمنى لكم رحلة سعيدة وتصلون بالسلامة.\nفريق الدعم في خدمتكم على مدار الساعة 🌟",
    },
  ];

  res.json({
    embassies,
    suppliers,
    visaTransactions,
    customers,
    passengers,
    templates,
  });
});

// 10. Helper to render text with real transaction/contact replacements
router.post("/whatsapp/chat/render-template", (req: Request, res: Response) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: "غير مصرح" });

  const { template_text, visa_id, embassy_id, supplier_id, customer_id, passenger_id } = req.body || {};
  let rendered = String(template_text || "");

  let targetPhone = "";
  let targetName = "";

  if (visa_id) {
    try {
      const v = db.prepare("SELECT * FROM travel_visas WHERE id = ?").get(visa_id) as any;
      if (v) {
        rendered = rendered
          .replace(/\{id\}/g, String(v.id || ""))
          .replace(/\{visa_no\}/g, String(v.visa_number || v.id || ""))
          .replace(/\{customer_name\}/g, String(v.customer_name || ""))
          .replace(/\{passport_no\}/g, String(v.passport_number || ""))
          .replace(/\{visa_type\}/g, String(v.visa_type || "تأشيرة سياحية"))
          .replace(/\{status\}/g, String(v.status || "قيد المعالجة"))
          .replace(/\{country\}/g, String(v.country || ""));
        targetPhone = v.customer_phone || "";
        targetName = v.customer_name || "";
      }
    } catch {}
  }

  if (embassy_id) {
    try {
      const e = db.prepare("SELECT * FROM travel_embassies WHERE id = ?").get(embassy_id) as any;
      if (e) {
        rendered = rendered.replace(/\{embassy_name\}/g, String(e.name || ""));
        targetPhone = e.whatsapp_number || e.phone || targetPhone;
        targetName = e.name || targetName;
      }
    } catch {}
  }

  if (supplier_id) {
    try {
      const s =
        (db.prepare("SELECT name, phone, whatsapp_number FROM travel_partner_offices WHERE id = ?").get(supplier_id) as any) ||
        (db.prepare("SELECT COALESCE(name_ar, name_en) as name, phone FROM travel_suppliers WHERE id = ?").get(supplier_id) as any);
      if (s) {
        rendered = rendered.replace(/\{supplier_name\}/g, String(s.name || ""));
        targetPhone = s.whatsapp_number || s.phone || targetPhone;
        targetName = s.name || targetName;
      }
    } catch {}
  }

  if (customer_id) {
    try {
      const c = db.prepare("SELECT name, phone FROM customers WHERE id = ?").get(customer_id) as any;
      if (c) {
        rendered = rendered.replace(/\{customer_name\}/g, String(c.name || ""));
        targetPhone = c.phone || targetPhone;
        targetName = c.name || targetName;
      }
    } catch {}
  }

  if (passenger_id) {
    try {
      const p = db.prepare("SELECT name_ar, name_en, passport_number, phone FROM travel_passengers WHERE id = ?").get(passenger_id) as any;
      if (p) {
        rendered = rendered
          .replace(/\{customer_name\}/g, String(p.name_ar || p.name_en || ""))
          .replace(/\{passport_no\}/g, String(p.passport_number || ""));
        targetPhone = p.phone || targetPhone;
        targetName = p.name_ar || p.name_en || targetName;
      }
    } catch {}
  }

  // Cleanup remaining unmatched tokens
  rendered = rendered
    .replace(/\{embassy_name\}/g, "السفارة الموقرة")
    .replace(/\{supplier_name\}/g, "المكتب المعتمد")
    .replace(/\{visa_no\}/g, "-")
    .replace(/\{customer_name\}/g, "العميل الكريم")
    .replace(/\{passport_no\}/g, "-")
    .replace(/\{visa_type\}/g, "تأشيرة")
    .replace(/\{status\}/g, "");

  res.json({
    ok: true,
    rendered_text: rendered,
    suggested_phone: targetPhone ? normalizeChatPhone(targetPhone) : "",
    suggested_name: targetName,
  });
});

export default router;
