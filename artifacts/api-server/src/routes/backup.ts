import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import crypto from "node:crypto";
import multer from "multer";
import { getAuthUser } from "./auth";
import { db, getActiveDatabasePath, createDatabaseInstance, resetEntireDatabase } from "../lib/sqlite";
import { getUploadsRootPath } from "../lib/db-paths";
import { hasGranularPermission, isSuperAdminUser } from "../lib/branch-access";
import { acquireSchedulerLock, PROCESS_LOCK_OWNER_ID, releaseSchedulerLock } from "../lib/scheduler-lock";
import {
  check4WhatsAppBackupReadiness,
  normalizeRecipientPhoneForBackup,
  send4WhatsAppCompressedBackup
} from "./travel-notifications";

const router = Router();
const upload = multer({ dest: os.tmpdir() });

const DEFAULT_BACKUP_DIR = path.join(os.homedir(), "OmniSystem_Backups");

export type WhatsappIntervalPreset = "30m" | "daily" | "monthly" | "bimonthly" | "custom";

const PRESET_TO_MINUTES: Record<Exclude<WhatsappIntervalPreset, "custom">, number> = {
  "30m": 30,
  "daily": 1440,
  "monthly": 43200,
  "bimonthly": 86400
};

interface BackupSettingsRecord {
  autoBackupEnabled: boolean;
  autoBackupIntervalMinutes: number;
  maxRetainedBackups: number;
  backupDir: string;
  whatsappBackupEnabled: boolean;
  whatsappRecipientPhone: string;
  whatsappIntervalPreset: WhatsappIntervalPreset;
  whatsappIntervalMinutes: number;
  whatsappScheduleAnchorAt: string | null;
  lastAutoBackupTime: string | null;
  lastWhatsappBackupAt: string | null;
  lastWhatsappBackupStatus: string;
  lastWhatsappBackupError: string;
  lastWhatsappBackupFile: string;
  lastWhatsappBackupSizeBytes: number;
}

let customBackupDir = DEFAULT_BACKUP_DIR;
let autoBackupEnabled = true;
let autoBackupIntervalMinutes = 30;
let maxRetainedBackups = 50;
let lastAutoBackupTime: Date | null = null;
let autoBackupHeartbeat: NodeJS.Timeout | null = null;
let autoBackupInitTimer: NodeJS.Timeout | null = null;
let localBackupInFlight = false;
let whatsappBackupInFlight = false;

// Temporary inspection cache
const tempInspectedFiles = new Map<string, { path: string; name: string; expiresAt: number }>();

// Clean old temp files periodically
const tempCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, item] of tempInspectedFiles.entries()) {
    if (item.expiresAt < now) {
      try {
        if (fs.existsSync(item.path)) fs.unlinkSync(item.path);
      } catch (e) {}
      tempInspectedFiles.delete(key);
    }
  }
}, 10 * 60 * 1000);
if (typeof tempCleanupTimer.unref === "function") {
  tempCleanupTimer.unref();
}

function ensureBackupSettingsTable(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_backup_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      auto_backup_enabled INTEGER DEFAULT 1,
      auto_backup_interval_minutes INTEGER DEFAULT 30,
      max_retained_backups INTEGER DEFAULT 50,
      backup_dir TEXT DEFAULT '',
      whatsapp_backup_enabled INTEGER DEFAULT 0,
      whatsapp_recipient_phone TEXT DEFAULT '',
      whatsapp_interval_preset TEXT DEFAULT 'daily',
      whatsapp_interval_minutes INTEGER DEFAULT 1440,
      whatsapp_schedule_anchor_at TEXT DEFAULT '',
      last_auto_backup_at TEXT DEFAULT '',
      last_whatsapp_backup_at TEXT DEFAULT '',
      last_whatsapp_backup_status TEXT DEFAULT '',
      last_whatsapp_backup_error TEXT DEFAULT '',
      last_whatsapp_backup_file TEXT DEFAULT '',
      last_whatsapp_backup_size_bytes INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    )
  `);

  db.prepare(`
    INSERT OR IGNORE INTO system_backup_settings (
      id, auto_backup_enabled, auto_backup_interval_minutes, max_retained_backups,
      backup_dir, whatsapp_backup_enabled, whatsapp_recipient_phone,
      whatsapp_interval_preset, whatsapp_interval_minutes
    ) VALUES (1, 1, 30, 50, ?, 0, '', 'daily', 1440)
  `).run(DEFAULT_BACKUP_DIR);
}

function loadBackupSettings(): BackupSettingsRecord {
  ensureBackupSettingsTable();
  const row = db.prepare("SELECT * FROM system_backup_settings WHERE id = 1").get() as any;
  const dirFromDb = String(row?.backup_dir || "").trim();
  const resolvedDir = dirFromDb || DEFAULT_BACKUP_DIR;
  const presetRaw = String(row?.whatsapp_interval_preset || "daily") as WhatsappIntervalPreset;
  const validPreset: WhatsappIntervalPreset =
    presetRaw === "30m" || presetRaw === "daily" || presetRaw === "monthly" || presetRaw === "bimonthly" || presetRaw === "custom"
      ? presetRaw
      : "daily";
  const intervalMins = Math.max(5, Number(row?.whatsapp_interval_minutes) || (validPreset !== "custom" ? PRESET_TO_MINUTES[validPreset] : 1440));

  customBackupDir = resolvedDir;
  autoBackupEnabled = Number(row?.auto_backup_enabled ?? 1) === 1;
  autoBackupIntervalMinutes = Math.max(1, Number(row?.auto_backup_interval_minutes) || 30);
  maxRetainedBackups = Math.max(5, Number(row?.max_retained_backups) || 50);
  if (row?.last_auto_backup_at) {
    const d = new Date(row.last_auto_backup_at);
    if (!Number.isNaN(d.getTime())) lastAutoBackupTime = d;
  }

  return {
    autoBackupEnabled,
    autoBackupIntervalMinutes,
    maxRetainedBackups,
    backupDir: resolvedDir,
    whatsappBackupEnabled: Number(row?.whatsapp_backup_enabled ?? 0) === 1,
    whatsappRecipientPhone: String(row?.whatsapp_recipient_phone || "").trim(),
    whatsappIntervalPreset: validPreset,
    whatsappIntervalMinutes: intervalMins,
    whatsappScheduleAnchorAt: row?.whatsapp_schedule_anchor_at ? String(row.whatsapp_schedule_anchor_at) : null,
    lastAutoBackupTime: row?.last_auto_backup_at ? String(row.last_auto_backup_at) : null,
    lastWhatsappBackupAt: row?.last_whatsapp_backup_at ? String(row.last_whatsapp_backup_at) : null,
    lastWhatsappBackupStatus: String(row?.last_whatsapp_backup_status || ""),
    lastWhatsappBackupError: String(row?.last_whatsapp_backup_error || ""),
    lastWhatsappBackupFile: String(row?.last_whatsapp_backup_file || ""),
    lastWhatsappBackupSizeBytes: Number(row?.last_whatsapp_backup_size_bytes || 0)
  };
}

function getBackupDir(): string {
  try {
    loadBackupSettings();
  } catch {}
  if (!fs.existsSync(customBackupDir)) {
    try {
      fs.mkdirSync(customBackupDir, { recursive: true });
    } catch (e) {
      console.error("Failed to create custom backup dir, falling back to default:", e);
      customBackupDir = DEFAULT_BACKUP_DIR;
      fs.mkdirSync(customBackupDir, { recursive: true });
    }
  }
  return customBackupDir;
}

getBackupDir();

function requireDeveloper(req: any, res: any) {
  const user = getAuthUser(req);
  if (!user) {
    res.status(401).json({ error: "غير مصرح. يرجى تسجيل الدخول أولاً" });
    return false;
  }
  if (isSuperAdminUser(user)) {
    return true;
  }
  if (!hasGranularPermission(user, "perm_admin_backup")) {
    res.status(403).json({ error: "ليس لديك صلاحية النسخ الاحتياطي واستعادة البيانات" });
    return false;
  }
  const role = user.role;
  const username = user.username;
  const hasAdminModule = Array.isArray(user.allowed_modules) && user.allowed_modules.includes("sys_admin");
  if (role === "admin" || role === "manager" || role === "developer" || username === "admin" || username === "developer" || role === "مدير" || hasAdminModule) {
    return true;
  }
  res.status(403).json({ error: "غير مصرح. هذه الصلاحية مقتصرة على مدراء النظام والمطورين." });
  return false;
}

// Pure-Node IEEE 802.3 CRC32 table for valid cross-platform ZIP archives
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function copyRecursiveSync(src: string, dest: string) {
  const exists = fs.existsSync(src);
  const stats = exists && fs.statSync(src);
  if (exists && stats && stats.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    fs.readdirSync(src).forEach((childItemName) => {
      copyRecursiveSync(path.join(src, childItemName), path.join(dest, childItemName));
    });
  } else if (exists) {
    fs.copyFileSync(src, dest);
  }
}

function getDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

export function createSingleFileZipBuffer(entryName: string, dataBuffer: Buffer): Buffer {
  const now = new Date();
  const { dosTime, dosDate } = getDosTimeDate(now);
  const nameBuf = Buffer.from(entryName, "utf8");
  const crc = computeCrc32(dataBuffer);
  const compressed = zlib.deflateRawSync(dataBuffer, { level: 6 });

  const useDeflate = compressed.length < dataBuffer.length;
  const payload = useDeflate ? compressed : dataBuffer;
  const method = useDeflate ? 8 : 0;

  // Local file header (30 bytes + filename)
  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4); // version needed to extract (2.0)
  localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
  localHeader.writeUInt16LE(method, 8);
  localHeader.writeUInt16LE(dosTime, 10);
  localHeader.writeUInt16LE(dosDate, 12);
  localHeader.writeUInt32LE(crc >>> 0, 14);
  localHeader.writeUInt32LE(payload.length >>> 0, 18);
  localHeader.writeUInt32LE(dataBuffer.length >>> 0, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28); // extra len
  nameBuf.copy(localHeader, 30);

  const centralDirOffset = localHeader.length + payload.length;

  // Central directory file header (46 bytes + filename)
  const centralHeader = Buffer.alloc(46 + nameBuf.length);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4); // version made by
  centralHeader.writeUInt16LE(20, 6); // version needed
  centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
  centralHeader.writeUInt16LE(method, 10);
  centralHeader.writeUInt16LE(dosTime, 12);
  centralHeader.writeUInt16LE(dosDate, 14);
  centralHeader.writeUInt32LE(crc >>> 0, 16);
  centralHeader.writeUInt32LE(payload.length >>> 0, 20);
  centralHeader.writeUInt32LE(dataBuffer.length >>> 0, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30); // extra len
  centralHeader.writeUInt16LE(0, 32); // comment len
  centralHeader.writeUInt16LE(0, 34); // disk number start
  centralHeader.writeUInt16LE(0, 36); // internal attrs
  centralHeader.writeUInt32LE(0, 38); // external attrs
  centralHeader.writeUInt32LE(0, 42); // relative offset of local header
  nameBuf.copy(centralHeader, 46);

  // End of central directory record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralHeader.length >>> 0, 12);
  eocd.writeUInt32LE(centralDirOffset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localHeader, payload, centralHeader, eocd]);
}

function formatIsoStampForFile(date: Date = new Date()): string {
  return date.toISOString().replace(/T/, "_").replace(/[:.]/g, "-").slice(0, 19);
}

async function dispatchCompressedDatabaseBackupToWhatsApp(
  recipientPhone: string,
  triggerType: "auto" | "manual_test" = "auto"
): Promise<{
  success: boolean;
  fileName?: string;
  zipSizeBytes?: number;
  dbSizeBytes?: number;
  sentAt?: string;
  recipientClean?: string;
  error?: string;
}> {
  if (whatsappBackupInFlight) {
    return { success: false, error: "عملية إرسال نسخة احتياطية لقاعدة البيانات قيد التنفيذ بالفعل، يرجى الانتظار." };
  }
  whatsappBackupInFlight = true;

  const stamp = formatIsoStampForFile();
  const dbEntryName = `OmniFly_DB_${stamp}.db`;
  const zipFileName = `OmniFly_Backup_${stamp}.zip`;
  const tempDbPath = path.join(os.tmpdir(), `omnifly_tmp_snap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.db`);
  const tempZipPath = path.join(os.tmpdir(), `omnifly_tmp_snap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.zip`);

  try {
    ensureBackupSettingsTable();
    const activeDbPath = getActiveDatabasePath();
    if (!fs.existsSync(activeDbPath)) {
      throw new Error("تعذر العثور على ملف قاعدة البيانات النشط.");
    }

    // Create a clean standalone SQLite snapshot containing all committed WAL transactions
    if (typeof (db as any).backupToFile === "function") {
      await (db as any).backupToFile(tempDbPath);
    } else {
      try { db.pragma("wal_checkpoint(TRUNCATE)"); } catch {
        try { db.pragma("wal_checkpoint(PASSIVE)"); } catch {}
      }
      fs.copyFileSync(activeDbPath, tempDbPath);
    }

    const dbStat = fs.statSync(tempDbPath);
    const dbSizeBytes = dbStat.size;
    if (dbSizeBytes === 0) {
      throw new Error("ملف قاعدة البيانات الملتقط فارغ ولا يمكن ضغطه أو إرساله.");
    }

    // Package the standalone SQLite snapshot into a standard IEEE CRC32 ZIP archive
    // so 4WhatsApp document endpoint accepts the attachment cleanly (avoids Invalid Document File! on .db)
    const dbBuffer = fs.readFileSync(tempDbPath);
    const zipBuffer = createSingleFileZipBuffer(dbEntryName, dbBuffer);
    if (
      zipBuffer.length < 22 ||
      zipBuffer[0] !== 0x50 ||
      zipBuffer[1] !== 0x4b ||
      zipBuffer[2] !== 0x03 ||
      zipBuffer[3] !== 0x04
    ) {
      throw new Error("فشل بناء أرشيف ZIP صالح للنسخة الاحتياطية.");
    }
    fs.writeFileSync(tempZipPath, zipBuffer);
    const zipSizeBytes = zipBuffer.length;

    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const formattedDate = nowDate.toLocaleString("ar-SA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });

    const messageText = [
      `🛡️ *نسخة احتياطية مضغوطة من قاعدة البيانات - نظام OmniFly Pro*`,
      `📅 التاريخ والوقت: ${formattedDate}`,
      `⚙️ نوع الإرسال: ${triggerType === "manual_test" ? "إرسال فوري / اختبار من الإعدادات" : "إرسال تلقائي مجدول (Auto-Backup Engine)"}`,
      `📦 اسم الملف المضغوط: ${zipFileName}`,
      `🗜️ الحجم بعد الضغط (.zip): ${(zipSizeBytes / 1024).toFixed(1)} KB (الأصلي: ${(dbSizeBytes / 1024).toFixed(1)} KB)`,
      `✅ تم إنشاء وضغط النسخة الاحتياطية بنجاح (فك الضغط لاستخراج ${dbEntryName}).`
    ].join("\n");

    const sendRes = await send4WhatsAppCompressedBackup({
      recipientPhone,
      messageText,
      localZipPath: tempZipPath,
      localDbPath: tempDbPath,
      fileName: zipFileName,
      triggerType
    });

    if (sendRes.dispatched) {
      const storedFileName = sendRes.deliveredFileName || zipFileName;
      db.prepare(`
        UPDATE system_backup_settings SET
          last_whatsapp_backup_at = ?,
          last_whatsapp_backup_status = 'sent',
          last_whatsapp_backup_error = '',
          last_whatsapp_backup_file = ?,
          last_whatsapp_backup_size_bytes = ?,
          updated_at = datetime('now', 'localtime')
        WHERE id = 1
      `).run(nowIso, storedFileName, zipSizeBytes);

      return {
        success: true,
        fileName: storedFileName,
        zipSizeBytes,
        dbSizeBytes,
        sentAt: nowIso,
        recipientClean: sendRes.recipientClean
      };
    }

    const errText = sendRes.error || "تعذر إرسال النسخة الاحتياطية المضغوطة (.zip) عبر 4WhatsApp.";
    db.prepare(`
      UPDATE system_backup_settings SET
        last_whatsapp_backup_status = 'failed',
        last_whatsapp_backup_error = ?,
        updated_at = datetime('now', 'localtime')
      WHERE id = 1
    `).run(errText);

    return {
      success: false,
      recipientClean: sendRes.recipientClean,
      error: errText
    };
  } catch (err: any) {
    const errText = err?.message || "فشل تجهيز أو ضغط أو إرسال النسخة الاحتياطية لقاعدة البيانات عبر واتساب.";
    try {
      db.prepare(`
        UPDATE system_backup_settings SET
          last_whatsapp_backup_status = 'failed',
          last_whatsapp_backup_error = ?,
          updated_at = datetime('now', 'localtime')
        WHERE id = 1
      `).run(errText);
    } catch {}
    return { success: false, error: errText };
  } finally {
    whatsappBackupInFlight = false;
    try { if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath); } catch {}
    try { if (fs.existsSync(tempZipPath)) fs.unlinkSync(tempZipPath); } catch {}
  }
}

export function performBackup(reason: string = "manual"): { success: boolean; path: string; name: string; size: number } {
  const dir = getBackupDir();
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const prefix = reason === "auto" ? "pos_auto_backup" : "pos_instant_backup";
  const backupFileName = `${prefix}_${timestamp}.db`;
  const backupFilePath = path.join(dir, backupFileName);

  const actualDbPath = getActiveDatabasePath();

  if (!fs.existsSync(actualDbPath)) {
    throw new Error(`قاعدة البيانات غير موجودة في المسار: ${actualDbPath}`);
  }

  // Verify database integrity before backup
  try {
    const integrityRes = db.pragma("integrity_check");
    const isOk = Array.isArray(integrityRes) && integrityRes.some(r => r.integrity_check === "ok" || Object.values(r).includes("ok"));
    if (!isOk) {
      console.warn("[Backup] Warning: database integrity check returned unexpected result:", integrityRes);
    }
  } catch (err) {
    console.warn("[Backup] Integrity check pragma warning:", err);
  }

  // Force checkpoint if WAL is used to sync data to disk
  try {
    db.pragma("wal_checkpoint(PASSIVE)");
  } catch (e) {
    // Ignore if not supported or busy
  }

  fs.copyFileSync(actualDbPath, backupFilePath);

  // Also copy WAL and SHM if they exist to ensure consistency
  if (fs.existsSync(actualDbPath + "-wal")) {
    try { fs.copyFileSync(actualDbPath + "-wal", backupFilePath + "-wal"); } catch (e) {}
  }
  if (fs.existsSync(actualDbPath + "-shm")) {
    try { fs.copyFileSync(actualDbPath + "-shm", backupFilePath + "-shm"); } catch (e) {}
  }

  // Generate SHA-256 checksum file for backup integrity verification
  try {
    const fileBuffer = fs.readFileSync(backupFilePath);
    const hash = crypto.createHash("sha256").update(fileBuffer).digest("hex");
    fs.writeFileSync(backupFilePath + ".sha256", `${hash}  ${backupFileName}\n`, "utf8");
  } catch (e) {
    console.error("Failed to generate backup sha256 checksum:", e);
  }

  // Also backup all system uploads, images, documents, passports, and attachments to guarantee 100% comprehensive preservation
  try {
    const uploadsSrc = getUploadsRootPath();
    if (fs.existsSync(uploadsSrc)) {
      const uploadsDest = backupFilePath + ".uploads";
      fs.mkdirSync(uploadsDest, { recursive: true });
      copyRecursiveSync(uploadsSrc, uploadsDest);
    }
  } catch (e) {
    console.error("Failed to backup central uploads directory:", e);
  }

  // Prune older backups if exceeding max limit
  try {
    const allBackups = fs.readdirSync(dir)
      .filter(f => f.endsWith(".db"))
      .map(f => ({ name: f, fullPath: path.join(dir, f), time: fs.statSync(path.join(dir, f)).mtime.getTime() }))
      .sort((a, b) => b.time - a.time);

    if (allBackups.length > maxRetainedBackups) {
      const toDelete = allBackups.slice(maxRetainedBackups);
      for (const item of toDelete) {
        try { fs.unlinkSync(item.fullPath); } catch (e) {}
        try { if (fs.existsSync(item.fullPath + "-wal")) fs.unlinkSync(item.fullPath + "-wal"); } catch (e) {}
        try { if (fs.existsSync(item.fullPath + "-shm")) fs.unlinkSync(item.fullPath + "-shm"); } catch (e) {}
        try { if (fs.existsSync(item.fullPath + ".sha256")) fs.unlinkSync(item.fullPath + ".sha256"); } catch (e) {}
        try {
          const upDir = item.fullPath + ".uploads";
          if (fs.existsSync(upDir)) fs.rmSync(upDir, { recursive: true, force: true });
        } catch (e) {}
      }
    }
  } catch (e) {
    console.error("Error during backup rotation:", e);
  }

  lastAutoBackupTime = new Date();
  try {
    ensureBackupSettingsTable();
    db.prepare("UPDATE system_backup_settings SET last_auto_backup_at = ? WHERE id = 1").run(lastAutoBackupTime.toISOString());
  } catch {}

  const stat = fs.statSync(backupFilePath);
  return { success: true, path: backupFilePath, name: backupFileName, size: stat.size };
}

async function runScheduledTick(): Promise<void> {
  try {
    const settings = loadBackupSettings();
    const nowMs = Date.now();

    // 1. Local disk Auto-Backup check
    if (settings.autoBackupEnabled && !localBackupInFlight) {
      const lastLocalMs = settings.lastAutoBackupTime ? Date.parse(settings.lastAutoBackupTime) : 0;
      const localIntervalMs = Math.max(1, settings.autoBackupIntervalMinutes) * 60 * 1000;
      if (!Number.isFinite(lastLocalMs) || lastLocalMs === 0 || nowMs - lastLocalMs >= localIntervalMs) {
        if (acquireSchedulerLock(db, "auto_backup_local", PROCESS_LOCK_OWNER_ID, 120)) {
          localBackupInFlight = true;
          try {
            const res = performBackup("auto");
            console.log(`[Auto-Backup] Saved scheduled snapshot successfully: ${res.name}`);
          } catch (err) {
            console.error("[Auto-Backup] Failed to take scheduled backup:", err);
          } finally {
            localBackupInFlight = false;
            releaseSchedulerLock(db, "auto_backup_local", PROCESS_LOCK_OWNER_ID);
          }
        }
      }
    }

    // 2. Scheduled 4WhatsApp compressed (.zip) backup check (immune to 32-bit timer overflow for 30d/60d)
    if (settings.whatsappBackupEnabled && settings.whatsappRecipientPhone && !whatsappBackupInFlight) {
      const waIntervalMs = Math.max(5, settings.whatsappIntervalMinutes) * 60 * 1000;
      const anchorStr = settings.whatsappScheduleAnchorAt || settings.lastWhatsappBackupAt || "";
      const anchorMs = anchorStr ? Date.parse(anchorStr) : NaN;

      if (!Number.isFinite(anchorMs)) {
        const initAnchor = new Date(nowMs).toISOString();
        db.prepare("UPDATE system_backup_settings SET whatsapp_schedule_anchor_at = ? WHERE id = 1").run(initAnchor);
      } else if (nowMs - anchorMs >= waIntervalMs) {
        if (acquireSchedulerLock(db, "auto_backup_whatsapp", PROCESS_LOCK_OWNER_ID, 300)) {
          whatsappBackupInFlight = true;
          try {
            const nextAnchor = new Date(nowMs).toISOString();
            db.prepare("UPDATE system_backup_settings SET whatsapp_schedule_anchor_at = ? WHERE id = 1").run(nextAnchor);
            console.log(`[Auto-Backup 4WhatsApp] Dispatching scheduled .zip backup (interval: ${settings.whatsappIntervalMinutes}m)...`);
            const waRes = await dispatchCompressedDatabaseBackupToWhatsApp(settings.whatsappRecipientPhone, "auto");
            if (waRes.success) {
              console.log(`[Auto-Backup 4WhatsApp] Dispatched ${waRes.fileName} cleanly to ${waRes.recipientClean}`);
            } else {
              console.warn(`[Auto-Backup 4WhatsApp] Scheduled send failed: ${waRes.error}`);
            }
          } finally {
            whatsappBackupInFlight = false;
            releaseSchedulerLock(db, "auto_backup_whatsapp", PROCESS_LOCK_OWNER_ID);
          }
        }
      }
    }
  } catch (err) {
    console.error("[Auto-Backup Heartbeat Error]:", err);
  }
}

function startAutoBackupEngine() {
  if (autoBackupHeartbeat) {
    clearInterval(autoBackupHeartbeat);
    autoBackupHeartbeat = null;
  }
  if (autoBackupInitTimer) {
    clearTimeout(autoBackupInitTimer);
    autoBackupInitTimer = null;
  }

  const settings = loadBackupSettings();
  if (!settings.autoBackupEnabled && !settings.whatsappBackupEnabled) return;

  // Check every 60 seconds so long intervals (monthly / bi-monthly) never trigger Node 32-bit timeout overflow
  autoBackupHeartbeat = setInterval(() => {
    void runScheduledTick();
  }, 60 * 1000);

  if (autoBackupHeartbeat && typeof (autoBackupHeartbeat as any).unref === "function") {
    (autoBackupHeartbeat as any).unref();
  }

  // Take an initial backup shortly after server boots if no backup exists yet
  autoBackupInitTimer = setTimeout(() => {
    try {
      const currentSettings = loadBackupSettings();
      if (currentSettings.autoBackupEnabled) {
        const dir = getBackupDir();
        const files = fs.readdirSync(dir).filter(f => f.endsWith(".db"));
        if (files.length === 0) {
          performBackup("auto");
        }
      }
    } catch (e) {}
  }, 10000);

  if (autoBackupInitTimer && typeof (autoBackupInitTimer as any).unref === "function") {
    (autoBackupInitTimer as any).unref();
  }
}

startAutoBackupEngine();

function computeNextWhatsappBackupAt(settings: BackupSettingsRecord): string | null {
  if (!settings.whatsappBackupEnabled) return null;
  const anchorStr = settings.whatsappScheduleAnchorAt || settings.lastWhatsappBackupAt;
  if (!anchorStr) return null;
  const anchorMs = Date.parse(anchorStr);
  if (!Number.isFinite(anchorMs)) return null;
  const nextMs = anchorMs + Math.max(5, settings.whatsappIntervalMinutes) * 60 * 1000;
  return new Date(nextMs).toISOString();
}

function validateAndPrepareBackupDir(rawPath: string): { valid: boolean; resolvedPath: string; error?: string } {
  const trimmed = String(rawPath || "").trim();
  if (!trimmed) {
    return { valid: false, resolvedPath: "", error: "يرجى تحديد مسار مجلد صالح لحفظ النسخ الاحتياطية." };
  }
  if (trimmed.includes("\0")) {
    return { valid: false, resolvedPath: "", error: "مسار المجلد يحتوي على رموز غير مسموحة." };
  }
  const resolved = path.resolve(trimmed);
  try {
    if (fs.existsSync(resolved)) {
      const st = fs.statSync(resolved);
      if (!st.isDirectory()) {
        return { valid: false, resolvedPath: resolved, error: "المسار المحدد يشير إلى ملف وليس مجلداً." };
      }
    } else {
      fs.mkdirSync(resolved, { recursive: true });
    }
    const probeFile = path.join(resolved, `.omnifly_write_probe_${Date.now()}`);
    fs.writeFileSync(probeFile, "ok", "utf8");
    fs.unlinkSync(probeFile);
    return { valid: true, resolvedPath: resolved };
  } catch (err: any) {
    return {
      valid: false,
      resolvedPath: resolved,
      error: `تعذر الكتابة في المجلد المحدد (${resolved}): ${err?.message || "تأكد من الصلاحيات"}`
    };
  }
}

// 1. Create a manual / instant backup now
router.post("/system/backup", (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const result = performBackup("manual");
    res.json({
      success: true,
      message: "تم إنشاء النسخة الاحتياطية اللحظية وحفظها بأمان على الجهاز بنجاح",
      path: result.path,
      name: result.name,
      size: result.size
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// 2. Download a specific backup or latest database backup directly
router.get("/system/backup/download/:filename?", (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const dir = getBackupDir();
    let targetFile = "";
    
    if (req.params.filename && req.params.filename !== "latest") {
      const safeName = path.basename(req.params.filename);
      targetFile = path.join(dir, safeName);
    } else {
      // Create a fresh instant snapshot and download it
      const snap = performBackup("instant_download");
      targetFile = snap.path;
    }

    if (!fs.existsSync(targetFile)) {
      return res.status(404).json({ error: "ملف النسخة الاحتياطية غير موجود" });
    }

    res.download(targetFile, path.basename(targetFile));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// 3. Delete a backup file
router.delete("/system/backup/:filename", (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const dir = getBackupDir();
    const safeName = path.basename(req.params.filename);
    const targetFile = path.join(dir, safeName);

    if (fs.existsSync(targetFile)) {
      fs.unlinkSync(targetFile);
      if (fs.existsSync(targetFile + "-wal")) {
        try { fs.unlinkSync(targetFile + "-wal"); } catch (e) {}
      }
      if (fs.existsSync(targetFile + "-shm")) {
        try { fs.unlinkSync(targetFile + "-shm"); } catch (e) {}
      }
      res.json({ success: true, message: "تم حذف النسخة الاحتياطية بنجاح" });
    } else {
      res.status(404).json({ error: "الملف غير موجود" });
    }
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// 4. Get backup engine settings & status (including WhatsApp backup schedule & 4WhatsApp readiness)
router.get("/system/backup/settings", async (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const settings = loadBackupSettings();
    const activePath = getActiveDatabasePath();
    const stat = fs.existsSync(activePath) ? fs.statSync(activePath) : null;
    const whatsappConnection = await check4WhatsAppBackupReadiness(false);

    res.json({
      autoBackupEnabled: settings.autoBackupEnabled,
      autoBackupIntervalMinutes: settings.autoBackupIntervalMinutes,
      maxRetainedBackups: settings.maxRetainedBackups,
      backupDir: getBackupDir(),
      activeDbPath: activePath,
      dbSize: stat ? stat.size : 0,
      lastAutoBackupTime: settings.lastAutoBackupTime,
      whatsappBackupEnabled: settings.whatsappBackupEnabled,
      whatsappRecipientPhone: settings.whatsappRecipientPhone,
      whatsappIntervalPreset: settings.whatsappIntervalPreset,
      whatsappIntervalMinutes: settings.whatsappIntervalMinutes,
      whatsappScheduleAnchorAt: settings.whatsappScheduleAnchorAt,
      nextWhatsappBackupAt: computeNextWhatsappBackupAt(settings),
      lastWhatsappBackupAt: settings.lastWhatsappBackupAt,
      lastWhatsappBackupStatus: settings.lastWhatsappBackupStatus,
      lastWhatsappBackupError: settings.lastWhatsappBackupError,
      lastWhatsappBackupFile: settings.lastWhatsappBackupFile,
      lastWhatsappBackupSizeBytes: settings.lastWhatsappBackupSizeBytes,
      whatsappConnection
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// 4.1 Verify live 4WhatsApp account credentials, API keys & QR session link
router.post("/system/backup/whatsapp/verify", async (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const readiness = await check4WhatsAppBackupReadiness(true);
    res.status(readiness.ok ? 200 : 400).json({
      success: readiness.ok,
      ...readiness
    });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message || "تعذر التحقق من اتصال 4WhatsApp" });
  }
});

// 4.2 Send a compressed (.zip) backup snapshot via 4WhatsApp right now (instant / test send)
router.post("/system/backup/whatsapp/send-now", async (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const currentSettings = loadBackupSettings();
    const targetPhoneRaw = String(req.body?.recipientPhone || currentSettings.whatsappRecipientPhone || "").trim();

    const readiness = await check4WhatsAppBackupReadiness(true);
    if (!readiness.ok) {
      return res.status(400).json({
        success: false,
        error: readiness.error || "بوابة 4WhatsApp غير مهيأة أو غير متصلة حالياً.",
        whatsappConnection: readiness
      });
    }

    const phoneCheck = normalizeRecipientPhoneForBackup(targetPhoneRaw, readiness.countryCode || "967");
    if (!phoneCheck.isValid) {
      return res.status(400).json({
        success: false,
        error: phoneCheck.error || "يرجى إدخال رقم واتساب صالح للمستلم."
      });
    }

    const result = await dispatchCompressedDatabaseBackupToWhatsApp(phoneCheck.cleanPhone, "manual_test");
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: result.error || "تعذر إرسال النسخة الاحتياطية لقاعدة البيانات عبر 4WhatsApp."
      });
    }

    res.json({
      ...result,
      success: true,
      message: `✅ تم تجهيز نسخة قاعدة البيانات (${result.fileName}) وإرسالها بنجاح إلى واتساب (${result.recipientClean}).`
    });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 4.3 Host directory browser for selecting a backup folder on PC (used when running in browser)
router.post("/system/backup/browse-folders", (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const requestedRaw = typeof req.body?.path === "string" ? req.body.path.trim() : "";
    if (requestedRaw.includes("\0")) {
      return res.status(400).json({ error: "مسار المجلد يحتوي على رموز غير صالحة" });
    }

    const homeDir = os.homedir();
    const quickCandidates: Array<{ label: string; path: string }> = [
      { label: "مجلد النسخ الافتراضي (OmniSystem_Backups)", path: DEFAULT_BACKUP_DIR },
      { label: "المجلد الرئيسي (Home)", path: homeDir },
      { label: "سطح المكتب (Desktop)", path: path.join(homeDir, "Desktop") },
      { label: "المستندات (Documents)", path: path.join(homeDir, "Documents") },
      { label: "التنزيلات (Downloads)", path: path.join(homeDir, "Downloads") }
    ];

    if (process.platform === "win32") {
      for (const letter of ["C", "D", "E", "F", "G", "H"]) {
        const drivePath = `${letter}:\\`;
        try {
          if (fs.existsSync(drivePath)) {
            quickCandidates.push({ label: `قرص (${letter}:)`, path: drivePath });
          }
        } catch {}
      }
    } else {
      quickCandidates.push({ label: "الجذر (/)", path: "/" });
    }

    const quickPaths = quickCandidates.filter((q) => {
      try {
        return fs.existsSync(q.path) && fs.statSync(q.path).isDirectory();
      } catch {
        return false;
      }
    });

    let targetDir = requestedRaw ? path.resolve(requestedRaw) : getBackupDir();
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      targetDir = homeDir;
    }

    const parentCandidate = path.dirname(targetDir);
    const parentPath = parentCandidate && parentCandidate !== targetDir ? parentCandidate : null;

    let folders: Array<{ name: string; path: string }> = [];
    try {
      const entries = fs.readdirSync(targetDir, { withFileTypes: true });
      folders = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "$RECYCLE.BIN" && entry.name !== "System Volume Information")
        .map((entry) => ({
          name: entry.name,
          path: path.join(targetDir, entry.name)
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      folders = [];
    }

    res.json({
      currentPath: targetDir,
      parentPath,
      quickPaths,
      folders
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message || "تعذر استعراض المجلدات" });
  }
});

// 5. Update backup engine settings (local + 4WhatsApp scheduled compressed backup)
router.post("/system/backup/settings", async (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const prev = loadBackupSettings();
    const {
      enabled,
      intervalMinutes,
      maxBackups,
      customPath,
      whatsappBackupEnabled,
      whatsappRecipientPhone,
      whatsappIntervalPreset,
      whatsappIntervalMinutes
    } = req.body || {};

    const nextAutoEnabled = enabled !== undefined ? Boolean(enabled) : prev.autoBackupEnabled;
    const nextAutoIntervalMins =
      intervalMinutes !== undefined && Number(intervalMinutes) >= 1
        ? Number(intervalMinutes)
        : prev.autoBackupIntervalMinutes;
    const nextMaxBackups =
      maxBackups !== undefined && Number(maxBackups) >= 5
        ? Number(maxBackups)
        : prev.maxRetainedBackups;

    let nextBackupDir = prev.backupDir;
    if (typeof customPath === "string" && customPath.trim()) {
      const dirCheck = validateAndPrepareBackupDir(customPath.trim());
      if (!dirCheck.valid) {
        return res.status(400).json({ error: dirCheck.error || "تعذر اعتماد مجلد النسخ الاحتياطي المحدد." });
      }
      nextBackupDir = dirCheck.resolvedPath;
    }

    const nextWaEnabled =
      whatsappBackupEnabled !== undefined ? Boolean(whatsappBackupEnabled) : prev.whatsappBackupEnabled;
    const rawWaPhone =
      whatsappRecipientPhone !== undefined ? String(whatsappRecipientPhone).trim() : prev.whatsappRecipientPhone;

    const rawPreset = String(whatsappIntervalPreset || prev.whatsappIntervalPreset || "daily") as WhatsappIntervalPreset;
    const nextWaPreset: WhatsappIntervalPreset =
      rawPreset === "30m" || rawPreset === "daily" || rawPreset === "monthly" || rawPreset === "bimonthly" || rawPreset === "custom"
        ? rawPreset
        : "daily";

    const nextWaIntervalMinutes =
      nextWaPreset === "custom"
        ? Math.max(5, Math.min(525600, Number(whatsappIntervalMinutes) || prev.whatsappIntervalMinutes || 1440))
        : PRESET_TO_MINUTES[nextWaPreset];

    let normalizedWaPhone = rawWaPhone;
    let verifiedConnectionSnapshot = await check4WhatsAppBackupReadiness(false);

    if (nextWaEnabled) {
      // Strictly verify 4WhatsApp link, account credentials, API keys & recipient phone on enable!
      const readiness = await check4WhatsAppBackupReadiness(true);
      verifiedConnectionSnapshot = readiness;
      if (!readiness.ok) {
        return res.status(400).json({
          error: readiness.error || "❌ تعذر تفعيل الإرسال التلقائي: بيانات حساب 4WhatsApp ومفاتيح الربط غير مكتملة أو غير متصلة.",
          whatsappConnection: readiness
        });
      }

      const phoneCheck = normalizeRecipientPhoneForBackup(rawWaPhone, readiness.countryCode || "967");
      if (!phoneCheck.isValid) {
        return res.status(400).json({
          error: phoneCheck.error || "❌ يرجى إدخال رقم هاتف واتساب صالح لاستلام النسخة الاحتياطية المضغوطة.",
          whatsappConnection: readiness
        });
      }
      normalizedWaPhone = phoneCheck.cleanPhone;
    } else if (rawWaPhone) {
      const phoneCheck = normalizeRecipientPhoneForBackup(rawWaPhone, verifiedConnectionSnapshot.countryCode || "967");
      if (phoneCheck.isValid) {
        normalizedWaPhone = phoneCheck.cleanPhone;
      }
    }

    // Reset schedule anchor when enabling WhatsApp auto-backup or changing interval duration
    const shouldResetWaAnchor =
      nextWaEnabled &&
      (!prev.whatsappBackupEnabled ||
        prev.whatsappIntervalPreset !== nextWaPreset ||
        prev.whatsappIntervalMinutes !== nextWaIntervalMinutes ||
        !prev.whatsappScheduleAnchorAt);

    const nextWaAnchor = nextWaEnabled
      ? (shouldResetWaAnchor ? new Date().toISOString() : prev.whatsappScheduleAnchorAt || new Date().toISOString())
      : prev.whatsappScheduleAnchorAt || "";

    db.prepare(`
      UPDATE system_backup_settings SET
        auto_backup_enabled = ?,
        auto_backup_interval_minutes = ?,
        max_retained_backups = ?,
        backup_dir = ?,
        whatsapp_backup_enabled = ?,
        whatsapp_recipient_phone = ?,
        whatsapp_interval_preset = ?,
        whatsapp_interval_minutes = ?,
        whatsapp_schedule_anchor_at = ?,
        updated_at = datetime('now', 'localtime')
      WHERE id = 1
    `).run(
      nextAutoEnabled ? 1 : 0,
      nextAutoIntervalMins,
      nextMaxBackups,
      nextBackupDir,
      nextWaEnabled ? 1 : 0,
      normalizedWaPhone,
      nextWaPreset,
      nextWaIntervalMinutes,
      nextWaAnchor || ""
    );

    customBackupDir = nextBackupDir;
    autoBackupEnabled = nextAutoEnabled;
    autoBackupIntervalMinutes = nextAutoIntervalMins;
    maxRetainedBackups = nextMaxBackups;

    startAutoBackupEngine();

    const updated = loadBackupSettings();
    res.json({
      success: true,
      message: nextWaEnabled
        ? "✅ تم التحقق من ربط 4WhatsApp بنجاح وتفعيل إرسال النسخ الاحتياطية لقاعدة البيانات (.db) تلقائياً."
        : "✅ تم حفظ إعدادات محرك النسخ الاحتياطي ومجلد الحفظ بنجاح.",
      settings: {
        ...updated,
        nextWhatsappBackupAt: computeNextWhatsappBackupAt(updated),
        whatsappConnection: verifiedConnectionSnapshot
      }
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// 6. List backups
router.get(["/system/backups", "/system/backup/list"], (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const dir = getBackupDir();
    const files = fs.readdirSync(dir)
      .filter(f => f.endsWith(".db"))
      .map(f => {
        const stats = fs.statSync(path.join(dir, f));
        return { 
          name: f, 
          path: path.join(dir, f), 
          size: stats.size, 
          createdAt: stats.mtime,
          isAuto: f.includes("auto")
        };
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    res.json(files);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// Helper: Safely inspect a database file and extract statistics & samples
function inspectDatabaseFile(targetDbPath: string, originalName: string) {
  const stat = fs.statSync(targetDbPath);
  let tempDb: any = null;
  try {
    tempDb = createDatabaseInstance(targetDbPath);
  } catch (e: any) {
    throw new Error(`تعذر قراءة ملف قاعدة البيانات: ${e.message}`);
  }

  const tablesRes = tempDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as any[];
  const tableNames: string[] = tablesRes.map(t => t.name);

  function getCount(tableName: string): number {
    if (!tableNames.includes(tableName)) return 0;
    try {
      return (tempDb.prepare(`SELECT COUNT(*) as c FROM ${tableName}`).get() as any)?.c || 0;
    } catch {
      return 0;
    }
  }

  function getActiveCount(tableName: string): number {
    try {
      return (db.prepare(`SELECT COUNT(*) as c FROM ${tableName}`).get() as any)?.c || 0;
    } catch {
      return 0;
    }
  }

  function getSamples(tableName: string, limit: number = 8): any[] {
    if (!tableNames.includes(tableName)) return [];
    try {
      return tempDb.prepare(`SELECT * FROM ${tableName} ORDER BY id DESC LIMIT ${limit}`).all() as any[];
    } catch {
      return [];
    }
  }

  // Statistical summary
  const passengersCount = getCount("passengers");
  const travelGroupsCount = getCount("travel_groups");
  const customersCount = getCount("customers");
  const ordersCount = getCount("orders");
  const vouchersCount = getCount("vouchers");
  const journalsCount = getCount("journal_entries");
  const suppliersCount = getCount("suppliers");
  const productsCount = getCount("products");
  const usersCount = getCount("users");
  const visasCount = getCount("travel_visas");
  const busBookingsCount = getCount("travel_bus_bookings");
  const hotelBookingsCount = getCount("travel_hotel_bookings");
  const accountsCount = getCount("accounts");

  // Sum total sales in incoming DB
  let totalSales = 0;
  if (tableNames.includes("orders")) {
    try {
      totalSales = (tempDb.prepare("SELECT SUM(total) as s FROM orders").get() as any)?.s || 0;
    } catch {}
  }

  // Current active DB stats for side-by-side comparison
  const currentStats = {
    passengers: getActiveCount("passengers"),
    travelGroups: getActiveCount("travel_groups"),
    customers: getActiveCount("customers"),
    orders: getActiveCount("orders"),
    vouchers: getActiveCount("vouchers"),
    journals: getActiveCount("journal_entries"),
    suppliers: getActiveCount("suppliers"),
    products: getActiveCount("products"),
    users: getActiveCount("users"),
    visas: getActiveCount("travel_visas"),
    busBookings: getActiveCount("travel_bus_bookings"),
    hotelBookings: getActiveCount("travel_hotel_bookings"),
    accounts: getActiveCount("accounts")
  };

  // Samples for preview
  const samplePassengers = getSamples("passengers");
  const sampleCustomers = getSamples("customers");
  const sampleOrders = getSamples("orders");
  const sampleVouchers = getSamples("vouchers");
  const sampleJournals = getSamples("journal_entries");

  tempDb.close();

  return {
    fileInfo: {
      name: originalName,
      sizeBytes: stat.size,
      sizeFormatted: `${(stat.size / 1024).toFixed(1)} KB (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`,
      createdAt: stat.mtime
    },
    tables: tableNames,
    statistics: {
      passengers: passengersCount,
      travelGroups: travelGroupsCount,
      customers: customersCount,
      orders: ordersCount,
      totalSales,
      vouchers: vouchersCount,
      journals: journalsCount,
      suppliers: suppliersCount,
      products: productsCount,
      users: usersCount,
      visas: visasCount,
      busBookings: busBookingsCount,
      hotelBookings: hotelBookingsCount,
      accounts: accountsCount
    },
    currentDatabaseStats: currentStats,
    samples: {
      passengers: samplePassengers,
      customers: sampleCustomers,
      orders: sampleOrders,
      vouchers: sampleVouchers,
      journals: sampleJournals
    }
  };
}

// 7. Inspect database before restore/merge (Upload or Local File)
router.post("/system/backup/inspect", upload.single("dbFile"), (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    let filePath = "";
    let originalName = "";

    if (req.file) {
      filePath = req.file.path;
      originalName = req.file.originalname || "uploaded_backup.db";
    } else if (req.body.filename) {
      const dir = getBackupDir();
      originalName = path.basename(req.body.filename);
      filePath = path.join(dir, originalName);
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: "ملف النسخة الاحتياطية غير موجود على الجهاز" });
      }
    } else {
      return res.status(400).json({ error: "يرجى تحديد أو رفع ملف قاعدة بيانات صالح" });
    }

    const inspection = inspectDatabaseFile(filePath, originalName);
    const tempKey = `insp_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    
    // Store in temp cache for 30 minutes
    tempInspectedFiles.set(tempKey, {
      path: filePath,
      name: originalName,
      expiresAt: Date.now() + 30 * 60 * 1000
    });

    res.json({
      success: true,
      tempKey,
      ...inspection
    });
  } catch (e: any) {
    console.error("Database inspection error:", e);
    res.status(500).json({ error: e.message });
  }
});

// 8. Confirm Full Replace / Restore
router.post(["/system/restore", "/system/backup/confirm-restore"], upload.single("dbFile"), (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    let sourcePath = "";
    let originalName = "pos.db";

    if (req.file) {
      sourcePath = req.file.path;
      originalName = req.file.originalname;
    } else if (req.body.tempKey) {
      const item = tempInspectedFiles.get(req.body.tempKey);
      if (!item || !fs.existsSync(item.path)) {
        return res.status(400).json({ error: "انتهت صلاحية جلسة الفحص، يرجى إعادة اختيار الملف" });
      }
      sourcePath = item.path;
      originalName = item.name;
    } else if (req.body.filename) {
      const dir = getBackupDir();
      originalName = path.basename(req.body.filename);
      sourcePath = path.join(dir, originalName);
    } else {
      return res.status(400).json({ error: "لم يتم تحديد ملف قاعدة البيانات" });
    }

    if (!fs.existsSync(sourcePath)) {
      return res.status(404).json({ error: "ملف قاعدة البيانات المصدر غير موجود" });
    }

    // Verify integrity of incoming SQLite backup BEFORE closing/overwriting central DB
    let checkDb: any = null;
    try {
      checkDb = createDatabaseInstance(sourcePath);
      const checkRows = checkDb.pragma("integrity_check");
      const ok = Array.isArray(checkRows) && checkRows.some((r: any) => Object.values(r).includes("ok"));
      if (!ok) {
        return res.status(400).json({ error: "فشل فحص سلامة ملف النسخة الاحتياطية (SQLite integrity_check failed)" });
      }
    } catch (verifyErr: any) {
      return res.status(400).json({ error: `ملف النسخة الاحتياطية تالف أو غير صالح: ${verifyErr?.message || verifyErr}` });
    } finally {
      try { checkDb?.close(); } catch {}
    }

    // Create a safety backup of the current database before replacing!
    try {
      performBackup("pre_restore");
    } catch (e) {}

    const actualDbPath = getActiveDatabasePath();

    // 1. Close database to unlock file on the system (critical for Windows/Linux)
    try {
      db.close();
      console.log("Database connection closed for restore.");
    } catch (err) {
      console.error("Error closing database:", err);
    }

    // 2. Clear WAL/SHM so SQLite doesn't overwrite from old logs on boot
    if (fs.existsSync(actualDbPath + "-wal")) {
      try { fs.unlinkSync(actualDbPath + "-wal"); } catch (e) {}
    }
    if (fs.existsSync(actualDbPath + "-shm")) {
      try { fs.unlinkSync(actualDbPath + "-shm"); } catch (e) {}
    }

    // 3. Replace DB file
    fs.copyFileSync(sourcePath, actualDbPath);

    // 4. Restore companion uploads archive if saved alongside this backup
    const uploadsBackupDir = sourcePath + ".uploads";
    if (fs.existsSync(uploadsBackupDir)) {
      try {
        copyRecursiveSync(uploadsBackupDir, getUploadsRootPath());
      } catch (upErr) {
        console.warn("Could not restore companion uploads directory:", upErr);
      }
    }

    // Delete temporary upload if needed
    if (req.file) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
    }

    res.json({ 
      success: true, 
      message: `تم استبدال واستعادة قاعدة البيانات بنجاح من (${originalName})! تم حفظ نسخة أمان لحظية من الحالة السابقة وإعادة تهيئة النظام.` 
    });

    // Clean exit so Electron or Node restarts fresh with new DB
    setTimeout(() => {
      process.exit(0);
    }, 1500);

  } catch (e: any) {
    console.error("Restore error:", e);
    res.status(500).json({ error: e.message });
  }
});

// 9. Smart Merge: Merges data from uploaded DB into current active DB without wiping existing data
router.post("/system/backup/merge", (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const { tempKey, filename, options } = req.body;
    let sourcePath = "";
    let originalName = "merge_source.db";

    if (tempKey) {
      const item = tempInspectedFiles.get(tempKey);
      if (!item || !fs.existsSync(item.path)) {
        return res.status(400).json({ error: "جلسة الفحص منتهية، يرجى إعادة اختيار الملف للفحص أولاً" });
      }
      sourcePath = item.path;
      originalName = item.name;
    } else if (filename) {
      const dir = getBackupDir();
      originalName = path.basename(filename);
      sourcePath = path.join(dir, originalName);
    } else {
      return res.status(400).json({ error: "يرجى تحديد مصدر قاعدة البيانات للدمج" });
    }

    // Take safety snapshot before merge
    try {
      performBackup("pre_merge");
    } catch (e) {}

    let sourceDb: any = null;
    try {
      sourceDb = createDatabaseInstance(sourcePath);
    } catch (e: any) {
      return res.status(400).json({ error: `تعذر فتح قاعدة البيانات المصدر للدمج: ${e.message}` });
    }

    const tablesRes = sourceDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as any[];
    const sourceTables: string[] = tablesRes.map(t => t.name);

    const stats = {
      customers: 0,
      passengers: 0,
      suppliers: 0,
      products: 0,
      travelGroups: 0,
      vouchers: 0,
      journalEntries: 0
    };

    db.exec("PRAGMA foreign_keys = OFF;");

    // 1. Merge Customers (match by phone or name)
    if (sourceTables.includes("customers")) {
      const srcCusts = sourceDb.prepare("SELECT * FROM customers").all() as any[];
      for (const c of srcCusts) {
        const exists = db.prepare("SELECT id FROM customers WHERE (phone IS NOT NULL AND phone != '' AND phone = ?) OR name = ?").get(c.phone, c.name);
        if (!exists) {
          try {
            db.prepare(`
              INSERT INTO customers (name, phone, email, address, balance, points, notes, national_id, passport_number, nationality, country, dob, gender, name_en, alternate_phone, employer, customer_type)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              c.name, c.phone || "", c.email || "", c.address || "", c.balance || 0, c.points || 0, c.notes || "",
              c.national_id || null, c.passport_number || null, c.nationality || null, c.country || null, c.dob || null, c.gender || null,
              c.name_en || null, c.alternate_phone || null, c.employer || null, c.customer_type || "individual"
            );
            stats.customers++;
          } catch (e) {}
        }
      }
    }

    // 2. Merge Travel Groups
    if (sourceTables.includes("travel_groups")) {
      const srcGroups = sourceDb.prepare("SELECT * FROM travel_groups").all() as any[];
      for (const g of srcGroups) {
        const exists = db.prepare("SELECT id FROM travel_groups WHERE code = ? OR name = ?").get(g.code, g.name);
        if (!exists) {
          try {
            db.prepare(`
              INSERT INTO travel_groups (name, code, group_type, leader_name, leader_phone, destination, start_date, end_date, total_seats, status, notes)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              g.name, g.code, g.group_type || "umrah", g.leader_name || "", g.leader_phone || "", g.destination || "",
              g.start_date || "", g.end_date || "", g.total_seats || 50, g.status || "active", g.notes || ""
            );
            stats.travelGroups++;
          } catch (e) {}
        }
      }
    }

    // 3. Merge Passengers (match by passport_number or name + group)
    if (sourceTables.includes("passengers")) {
      const srcPass = sourceDb.prepare("SELECT * FROM passengers").all() as any[];
      for (const p of srcPass) {
        const exists = db.prepare("SELECT id FROM passengers WHERE (passport_number IS NOT NULL AND passport_number != '' AND passport_number = ?) OR (name = ? AND travel_date = ?)").get(p.passport_number, p.name, p.travel_date);
        if (!exists) {
          try {
            db.prepare(`
              INSERT INTO passengers (
                name, passport_number, nationality, travel_date, visa_number, phone, status, hotel_name, group_id, notes,
                border_number, sponsor_name, transport_company, entry_port, trip_type, seat_number, room_number,
                gender, birth_date, passport_issue_date, passport_expiry_date, national_id, city, country,
                package_name, departure_date, relative_name, relative_phone, relative_relation, custom_trip_duration
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              p.name, p.passport_number, p.nationality || "يمني", p.travel_date || null, p.visa_number || "", p.phone || "", p.status || "نشط",
              p.hotel_name || "", p.group_id || null, p.notes || "", p.border_number || "", p.sponsor_name || "", p.transport_company || "",
              p.entry_port || "", p.trip_type || "بر", p.seat_number || "", p.room_number || "", p.gender || "ذكر", p.birth_date || "",
              p.passport_issue_date || "", p.passport_expiry_date || "", p.national_id || "", p.city || "مكة المكرمة", p.country || "اليمن",
              p.package_name || "", p.departure_date || "", p.relative_name || "", p.relative_phone || "", p.relative_relation || "", p.custom_trip_duration || null
            );
            stats.passengers++;
          } catch (e) {}
        }
      }
    }

    // 4. Merge Suppliers (match by name or phone)
    if (sourceTables.includes("suppliers")) {
      const srcSupp = sourceDb.prepare("SELECT * FROM suppliers").all() as any[];
      for (const s of srcSupp) {
        const exists = db.prepare("SELECT id FROM suppliers WHERE name = ? OR (phone IS NOT NULL AND phone != '' AND phone = ?)").get(s.name, s.phone);
        if (!exists) {
          try {
            db.prepare(`
              INSERT INTO suppliers (name, phone, email, address, balance, contact_person, notes, tax_number, commercial_register)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(s.name, s.phone || "", s.email || "", s.address || "", s.balance || 0, s.contact_person || "", s.notes || "", s.tax_number || "", s.commercial_register || "");
            stats.suppliers++;
          } catch (e) {}
        }
      }
    }

    // 5. Merge Products / Services (match by barcode or name)
    if (sourceTables.includes("products")) {
      const srcProds = sourceDb.prepare("SELECT * FROM products").all() as any[];
      for (const p of srcProds) {
        const exists = db.prepare("SELECT id FROM products WHERE (barcode IS NOT NULL AND barcode != '' AND barcode = ?) OR name = ?").get(p.barcode, p.name);
        if (!exists) {
          try {
            db.prepare(`
              INSERT INTO products (name, barcode, cost_price, sale_price, stock, category_id, min_stock, active)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(p.name, p.barcode || "", p.cost_price || 0, p.sale_price || 0, p.stock || 0, p.category_id || 1, p.min_stock || 0, p.active !== 0 ? 1 : 0);
            stats.products++;
          } catch (e) {}
        }
      }
    }

    db.exec("PRAGMA foreign_keys = ON;");
    sourceDb.close();

    res.json({
      success: true,
      message: `تم دمج واستيراد السجلات بنجاح من (${originalName})! تم إضافة السجلات الفريدة مع الحفاظ التام على بياناتك الحالية.`,
      statsMerged: stats
    });

  } catch (e: any) {
    console.error("Merge error:", e);
    res.status(500).json({ error: e.message });
  }
});

// 10. Factory Reset: Completely clears all transactional database tables with pre-backup
router.post("/system/reset-database", (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const { confirmText } = req.body;
    if (confirmText !== "تصفير" && confirmText !== "RESET" && confirmText !== "حذف_الكل") {
      return res.status(400).json({ error: 'لإتمام التصفير الأمني، يرجى كتابة كلمة "تصفير" للتأكيد.' });
    }

    // 1. Take a safe instant backup snapshot before wiping
    let preBackupPath = "";
    try {
      const b = performBackup("pre_factory_reset");
      preBackupPath = b.path;
    } catch (e) {}

    // 2. Perform database wipe
    const result = resetEntireDatabase();

    res.json({
      success: true,
      message: "تم تصفير ومحو كافة سجلات وبيانات قاعدة البيانات بنجاح، وتهيئة النظام كنسخة نظيفة وجديدة.",
      preBackupPath,
      deletedCounts: result.deletedCounts
    });

  } catch (e: any) {
    console.error("Database reset error:", e);
    res.status(500).json({ error: e.message });
  }
});

// 11. Restore local backup (direct from server-side folder)
router.post("/system/restore-local", (req, res) => {
  if (!requireDeveloper(req, res)) return;
  try {
    const { filename } = req.body;
    if (!filename) {
      return res.status(400).json({ error: "اسم ملف النسخة الاحتياطية مطلوب" });
    }

    const dir = getBackupDir();
    const safeFilename = path.basename(filename);
    const sourceFilePath = path.join(dir, safeFilename);

    if (!fs.existsSync(sourceFilePath)) {
      return res.status(404).json({ error: "ملف النسخة الاحتياطية غير موجود على الجهاز" });
    }

    // Verify integrity of selected local SQLite backup before overwriting active DB
    let checkDb: any = null;
    try {
      checkDb = createDatabaseInstance(sourceFilePath);
      const checkRows = checkDb.pragma("integrity_check");
      const ok = Array.isArray(checkRows) && checkRows.some((r: any) => Object.values(r).includes("ok"));
      if (!ok) {
        return res.status(400).json({ error: "فشل فحص سلامة ملف النسخة الاحتياطية المحلية (integrity_check failed)" });
      }
    } catch (verifyErr: any) {
      return res.status(400).json({ error: `ملف النسخة الاحتياطية المحلية تالف أو غير صالح: ${verifyErr?.message || verifyErr}` });
    } finally {
      try { checkDb?.close(); } catch {}
    }

    // Create a safety backup first
    try {
      performBackup("pre_restore");
    } catch (e) {}

    const actualDbPath = getActiveDatabasePath();

    // 1. Close database to unlock file on the system
    try {
      db.close();
      console.log("Database connection closed for local restore.");
    } catch (err) {
      console.error("Error closing database:", err);
    }

    // 2. Clear WAL/SHM
    if (fs.existsSync(actualDbPath + "-wal")) {
      try { fs.unlinkSync(actualDbPath + "-wal"); } catch (e) {}
    }
    if (fs.existsSync(actualDbPath + "-shm")) {
      try { fs.unlinkSync(actualDbPath + "-shm"); } catch (e) {}
    }

    // 3. Force remove old DB file
    try {
      if (fs.existsSync(actualDbPath)) {
        fs.unlinkSync(actualDbPath);
      }
    } catch (e) {
      console.warn("Could not delete old DB file directly, overwriting...", e);
    }

    // 4. Copy the selected local backup file
    fs.copyFileSync(sourceFilePath, actualDbPath);

    // 5. Restore companion uploads directory if present
    const uploadsBackupDir = sourceFilePath + ".uploads";
    if (fs.existsSync(uploadsBackupDir)) {
      try {
        copyRecursiveSync(uploadsBackupDir, getUploadsRootPath());
      } catch (upErr) {
        console.warn("Could not restore companion uploads directory:", upErr);
      }
    }

    res.json({ success: true, message: `تمت استعادة النسخة الاحتياطية (${safeFilename}) بنجاح. سيتم إعادة تشغيل الخادم والبرنامج الآن لتطبيق البيانات المستعادة.` });

    setTimeout(() => {
      process.exit(0);
    }, 1500);

  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
