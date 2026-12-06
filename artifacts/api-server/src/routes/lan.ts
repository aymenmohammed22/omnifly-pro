import { Router } from "express";
import os from "node:os";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { masterDb, db, deleteSession, getSessionInfo, checkpointDatabase } from "../lib/sqlite";
import { getAuthUser } from "./auth";
import { isSuperAdminUser } from "../lib/branch-access";
import { recordAuditLog } from "./audit";
import {
  ensureLanTablesInitialized,
  getLanServerConfig,
  getServerProcessStartTimeIso,
  recordLanDeviceLog,
} from "../lib/lan-schema";
import {
  broadcastLanEvent,
  checkTcpPort,
  getActiveSseSubscribersCount,
  getLocalNetworkInterfaces,
  getPrimaryLanIp,
  probeManualNetworkHost,
  registerLanSseClient,
  scanLocalNetworkDevices,
} from "../lib/lan-network";

const router = Router();

const joinRequestBuckets = new Map<string, number[]>();

function isJoinRequestRateLimited(ip: string): boolean {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const maxReqs = 15;
  const prev = (joinRequestBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (prev.length >= maxReqs) {
    joinRequestBuckets.set(ip, prev);
    return true;
  }
  prev.push(now);
  joinRequestBuckets.set(ip, prev);
  if (joinRequestBuckets.size > 500) {
    for (const [k, arr] of joinRequestBuckets.entries()) {
      if (arr.every((ts) => now - ts >= windowMs)) joinRequestBuckets.delete(k);
    }
  }
  return false;
}

function hashDeviceSecret(secret: string): string {
  return crypto.createHash("sha256").update(String(secret || "")).digest("hex");
}

function resolveClientIp(req: any): string {
  const fwd = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  const raw = fwd || req.socket?.remoteAddress || req.ip || "";
  return raw.replace(/^::ffff:/, "") || "127.0.0.1";
}

function requireLanAdmin(req: any, res: any): any | null {
  const user = getAuthUser(req);
  if (!user) {
    res.status(401).json({ error: "غير مصرح - يرجى تسجيل الدخول" });
    return null;
  }
  const hasPerm =
    isSuperAdminUser(user) ||
    Boolean((user as any).perm_admin_settings) ||
    Boolean((user as any).perm_admin_users) ||
    String(user.role || "").toLowerCase() === "branch_manager";
  if (!hasPerm) {
    res.status(403).json({ error: "صلاحياتك لا تسمح بإدارة الخادم الرئيسي والأجهزة الشبكية" });
    return null;
  }
  return user;
}

function computeUptimeDisplay(startedIso: string): { seconds: number; formatted: string } {
  const startMs = Date.parse(startedIso);
  const diffSec = Math.max(0, Math.floor((Date.now() - (Number.isNaN(startMs) ? Date.now() : startMs)) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} يوم`);
  if (hours > 0 || days > 0) parts.push(`${hours} ساعة`);
  parts.push(`${mins} دقيقة`);
  parts.push(`${secs} ثانية`);
  return { seconds: diffSec, formatted: parts.join(" • ") };
}

// ── 1. Public LAN Handshake & Server Info (Used by OmniFly Pro Client) ───
router.get("/lan/server-info", (_req, res) => {
  ensureLanTablesInitialized();
  const cfg = getLanServerConfig();
  const primaryIp = getPrimaryLanIp();
  const uptime = computeUptimeDisplay(getServerProcessStartTimeIso());

  res.json({
    ok: true,
    product: "OmniFly Pro",
    serverName: cfg.server_name,
    hostName: cfg.host_name || os.hostname(),
    serverUuid: cfg.server_uuid,
    localIp: primaryIp,
    listenPort: cfg.listen_port,
    serverStatus: cfg.maintenance_mode ? "maintenance" : "running",
    maintenanceMode: Boolean(cfg.maintenance_mode),
    requireDeviceApproval: Boolean(cfg.require_device_approval),
    heartbeatIntervalSec: cfg.heartbeat_interval_sec || 15,
    systemVersion: cfg.system_version || "2.0.0-LAN",
    databaseStatus: "sqlite-wal-central",
    uptimeFormatted: uptime.formatted,
  });
});

// ── 2. Real-time SSE Event Stream (Admin Notifications + Client Sync) ──────
router.get("/lan/events", (req, res) => {
  const authHeader = req.headers?.authorization;
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : typeof req.query?.token === "string"
    ? req.query.token.trim()
    : "";
  const session = bearerToken ? getSessionInfo(bearerToken) : undefined;
  const roleParam = String(req.query?.role || "client") === "admin" && session?.userId ? "admin" : "client";
  const deviceIdParam = typeof req.query?.deviceId === "string" ? req.query.deviceId.trim() : undefined;

  registerLanSseClient(res, {
    role: roleParam,
    deviceId: deviceIdParam,
    userId: session?.userId,
  });
});

// ── 3. Main Server Settings (GET / PUT / Diagnostics / Restart) ────────────
router.get("/lan/server-settings", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  ensureLanTablesInitialized();
  const cfg = getLanServerConfig();
  const interfaces = getLocalNetworkInterfaces();
  const primaryIp = getPrimaryLanIp();
  const uptime = computeUptimeDisplay(getServerProcessStartTimeIso());

  let dbIntegrity = "ok";
  let dbMode = "wal";
  try {
    const modeRow = masterDb.prepare("PRAGMA journal_mode").get() as Record<string, any> | undefined;
    dbMode = modeRow ? String(Object.values(modeRow)[0] || "wal") : "wal";
    const qcRow = masterDb.prepare("PRAGMA quick_check").get() as Record<string, any> | undefined;
    dbIntegrity = qcRow ? String(Object.values(qcRow)[0] || "ok") : "ok";
  } catch {
    dbIntegrity = "warning";
  }

  const totalDevices = (masterDb.prepare("SELECT COUNT(*) as c FROM lan_devices WHERE status != 'rejected'").get() as any)?.c || 0;
  const approvedDevices = (masterDb.prepare("SELECT COUNT(*) as c FROM lan_devices WHERE status = 'approved'").get() as any)?.c || 0;
  const onlineDevices = (masterDb.prepare("SELECT COUNT(*) as c FROM lan_devices WHERE status = 'approved' AND connection_status = 'online'").get() as any)?.c || 0;
  const pendingDevices = (masterDb.prepare("SELECT COUNT(*) as c FROM lan_devices WHERE status = 'pending'").get() as any)?.c || 0;
  const activeSessions = (masterDb.prepare("SELECT COUNT(*) as c FROM lan_device_sessions WHERE status = 'active'").get() as any)?.c || 0;

  res.json({
    config: cfg,
    runtime: {
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.arch()}`,
      primaryIp,
      interfaces,
      port: Number(process.env.ELECTRON_WORKER_PORT || process.env.PORT || cfg.listen_port || 3000),
      serverStatus: cfg.maintenance_mode ? "maintenance" : "running",
      databaseEngine: `SQLite Central (${dbMode.toUpperCase()})`,
      databaseStatus: dbIntegrity.toLowerCase() === "ok" ? "متصلة وسليمة" : "يتطلب فحص",
      databaseIntegrity: dbIntegrity,
      networkStatus: interfaces.length > 0 ? "متصل بالشبكة المحلية (LAN)" : "واجهة محلية فقط",
      startedAt: getServerProcessStartTimeIso(),
      uptimeSeconds: uptime.seconds,
      uptimeFormatted: uptime.formatted,
      sseClientsCount: getActiveSseSubscribersCount(),
      httpsEnabled: Boolean(
        process.env.OMNIFLY_HTTPS_CERT &&
          process.env.OMNIFLY_HTTPS_KEY &&
          fs.existsSync(process.env.OMNIFLY_HTTPS_CERT) &&
          fs.existsSync(process.env.OMNIFLY_HTTPS_KEY)
      ),
      httpsPort: Number(process.env.OMNIFLY_HTTPS_PORT || 3443),
      nodeVersion: process.version,
      processId: process.pid,
      stats: {
        totalDevices,
        approvedDevices,
        onlineDevices,
        offlineDevices: Math.max(0, approvedDevices - onlineDevices),
        pendingDevices,
        activeSessions,
      },
      ipRecommendation: {
        isPrivateLanIp: primaryIp.startsWith("192.168.") || primaryIp.startsWith("10.") || /^172\.(1[6-9]|2\d|3[0-1])\./.test(primaryIp),
        recommendedPort: Number(process.env.ELECTRON_WORKER_PORT || process.env.PORT || cfg.listen_port || 3000),
        staticIpGuidance: "يوصى بتعيين عنوان IP ثابت للجهاز الرئيسي أو حجز DHCP Reservation في إعدادات الراوتر لمنع تغير عنوان الخادم بعد إعادة التشغيل.",
      },
    },
  });
});

router.put("/lan/server-settings", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  ensureLanTablesInitialized();
  const {
    server_name,
    listen_port,
    advertised_ip,
    require_device_approval,
    auto_discover_enabled,
    maintenance_mode,
    heartbeat_interval_sec,
    max_client_devices,
    allow_http_lan,
    use_https_lan,
  } = req.body || {};

  const current = getLanServerConfig();
  const nextMaintenance = maintenance_mode !== undefined ? (maintenance_mode ? 1 : 0) : current.maintenance_mode;

  masterDb.prepare(`
    UPDATE lan_server_config
    SET server_name = ?,
        listen_port = ?,
        advertised_ip = ?,
        require_device_approval = ?,
        auto_discover_enabled = ?,
        maintenance_mode = ?,
        heartbeat_interval_sec = ?,
        max_client_devices = ?,
        allow_http_lan = ?,
        use_https_lan = ?,
        updated_at = datetime('now', 'localtime')
    WHERE id = 1
  `).run(
    String(server_name || current.server_name).trim(),
    Math.max(1024, Math.min(65535, Number(listen_port || current.listen_port || 3000))),
    String(advertised_ip !== undefined ? advertised_ip : current.advertised_ip || "").trim(),
    require_device_approval !== undefined ? (require_device_approval ? 1 : 0) : current.require_device_approval,
    auto_discover_enabled !== undefined ? (auto_discover_enabled ? 1 : 0) : current.auto_discover_enabled,
    nextMaintenance,
    Math.max(5, Math.min(120, Number(heartbeat_interval_sec || current.heartbeat_interval_sec || 15))),
    Math.max(1, Math.min(500, Number(max_client_devices || current.max_client_devices || 50))),
    allow_http_lan !== undefined ? (allow_http_lan ? 1 : 0) : current.allow_http_lan,
    use_https_lan !== undefined ? (use_https_lan ? 1 : 0) : current.use_https_lan
  );

  recordLanDeviceLog({
    eventType: "server_config",
    severity: "info",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `تم تحديث إعدادات الجهاز الرئيسي بواسطة (${user.name || user.username})`,
  });

  if (nextMaintenance !== current.maintenance_mode) {
    broadcastLanEvent("server_maintenance", {
      maintenanceMode: Boolean(nextMaintenance),
      message: nextMaintenance ? "تم تفعيل وضع الصيانة على الخادم الرئيسي" : "عاد الخادم الرئيسي للعمل بشكل طبيعي",
    });
  }

  recordAuditLog({
    userId: user.id,
    userName: user.name || user.username,
    action: "تحديث إعدادات الجهاز الرئيسي LAN",
    actionType: "update",
    entityType: "lan_server",
    entityId: 1,
    ipAddress: resolveClientIp(req),
    module: "lan",
    details: "تم حفظ إعدادات الشبكة والأجهزة",
  });
  res.json({ ok: true, config: getLanServerConfig() });
});

router.post("/lan/server/check-connectivity", async (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const cfg = getLanServerConfig();
  const primaryIp = getPrimaryLanIp();
  const port = Number(process.env.ELECTRON_WORKER_PORT || process.env.PORT || cfg.listen_port || 3000);
  const loopbackOk = await checkTcpPort("127.0.0.1", port, 600);
  const lanIpOk = primaryIp !== "127.0.0.1" ? await checkTcpPort(primaryIp, port, 800) : loopbackOk;

  let dbOk = false;
  try {
    const r = masterDb.prepare("SELECT 1 as ok").get() as any;
    dbOk = Boolean(r?.ok === 1);
  } catch {}

  res.json({
    ok: loopbackOk && dbOk,
    checks: {
      apiLoopback: loopbackOk,
      lanInterfaceReachable: lanIpOk,
      databaseCentralOk: dbOk,
      primaryIp,
      port,
      checkedAt: new Date().toISOString(),
    },
  });
});

router.post("/lan/server/restart-service", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  checkpointDatabase(masterDb);
  if (db && db !== masterDb) checkpointDatabase(db);

  recordLanDeviceLog({
    eventType: "server_restart",
    severity: "warning",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `طلب المدير (${user.name || user.username}) إعادة تهيئة وإنعاش خدمات الشبكة والاتصالات على الجهاز الرئيسي`,
  });

  broadcastLanEvent("server_restarted", {
    message: "تم تحديث خدمات الخادم الرئيسي بنجاح",
  });

  res.json({
    ok: true,
    message: "تم تنفيذ نقطة حفظ قاعدة البيانات (Checkpoint) وإنعاش خدمات الاتصال بالشبكة بنجاح",
    restartedAt: new Date().toISOString(),
  });
});

// ── 4. Network Device Discovery ───────────────────────────────────────────
router.get("/lan/discovery/scan", async (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const nodes = await scanLocalNetworkDevices({ quick: req.query.quick === "1" });
  res.json({
    ok: true,
    scannedAt: new Date().toISOString(),
    nodes,
    notice: "قد تحجب بعض الجدران النارية أو أجهزة التوجيه استجابة الفحص التلقائي؛ يمكنك استخدام الإضافة اليدوية عبر IP أو اسم الجهاز.",
  });
});

router.post("/lan/discovery/scan", async (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const nodes = await scanLocalNetworkDevices({ quick: false });
  recordLanDeviceLog({
    eventType: "discovered",
    severity: "info",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `فحص يدوي للشبكة المحلية: تم العثور على ${nodes.length} جهاز/عقدة`,
  });
  res.json({
    ok: true,
    scannedAt: new Date().toISOString(),
    nodes,
  });
});

router.post("/lan/discovery/manual", async (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const { host_or_ip, port, device_name } = req.body || {};
  if (!host_or_ip || !String(host_or_ip).trim()) {
    res.status(400).json({ error: "يرجى إدخال عنوان IP أو اسم الجهاز" });
    return;
  }

  const probe = await probeManualNetworkHost(String(host_or_ip).trim(), port ? Number(port) : undefined);
  res.json({
    ok: true,
    probe: {
      ...probe,
      device_name: device_name || probe.hostname,
    },
  });
});

// ── 5. Client Join Request, Approval & Secure Pairing ─────────────────────
router.post("/lan/devices/join-request", (req, res) => {
  ensureLanTablesInitialized();
  const clientIp = resolveClientIp(req);
  if (isJoinRequestRateLimited(clientIp)) {
    recordLanDeviceLog({
      eventType: "security_alert",
      severity: "security",
      ipAddress: clientIp,
      message: "تم تجاوز الحد المسموح لطلبات انضمام الأجهزة من نفس عنوان الشبكة (Rate Limit)",
    });
    res.status(429).json({
      error: "تم تجاوز الحد المسموح لطلبات الانضمام مؤقتاً، يرجى الانتظار عدة دقائق ثم المحاولة.",
    });
    return;
  }

  const cfg = getLanServerConfig();
  const {
    device_fingerprint,
    device_name,
    hostname,
    mac_address,
    os_platform,
    os_user,
    client_version,
    notes,
  } = req.body || {};

  const cleanHost = String(hostname || device_name || clientIp).trim();
  const cleanMac = mac_address ? String(mac_address).trim().toUpperCase() : null;
  const fingerprint = String(device_fingerprint || cleanMac || `${cleanHost}|${clientIp}`).trim();

  // Check duplicate device by fingerprint or MAC or hostname+IP
  const existing = masterDb.prepare(`
    SELECT * FROM lan_devices
    WHERE device_fingerprint = ?
       OR (mac_address IS NOT NULL AND mac_address = ?)
       OR (hostname = ? AND ip_address = ?)
    LIMIT 1
  `).get(fingerprint, cleanMac || "__NONE__", cleanHost, clientIp) as any;

  if (existing) {
    if (existing.status === "revoked" || existing.status === "disabled") {
      res.status(403).json({
        ok: false,
        status: existing.status,
        deviceId: existing.device_id,
        error: existing.status === "revoked"
          ? "تم إلغاء اعتماد هذا الجهاز من قبل المدير ولا يمكنه الاتصال"
          : "هذا الجهاز معطل حالياً من لوحة إدارة الأجهزة",
      });
      return;
    }

    if (existing.status === "approved") {
      // Re-issue a temporary pairing token if client lost local pairing secret and hasn't consumed pairing yet, OR prompt re-pair check
      masterDb.prepare(`
        UPDATE lan_devices
        SET ip_address = ?, last_ip = ?, os_platform = COALESCE(?, os_platform),
            os_user = COALESCE(?, os_user), client_version = COALESCE(?, client_version),
            last_seen_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(clientIp, clientIp, os_platform || null, os_user || null, client_version || null, existing.id);

      res.json({
        ok: true,
        alreadyRegistered: true,
        status: "approved",
        deviceId: existing.device_id,
        deviceName: existing.custom_name || existing.device_name,
        pairingToken: existing.pairing_consumed === 0 ? existing.pairing_token : null,
        message: "هذا الجهاز مسجل ومعتمد مسبقاً في النظام.",
      });
      return;
    }

    // Pending or previously rejected -> renew pending request cleanly without duplicating rows
    masterDb.prepare(`
      UPDATE lan_devices
      SET status = 'pending',
          ip_address = ?,
          last_ip = ?,
          device_name = ?,
          hostname = ?,
          os_platform = COALESCE(?, os_platform),
          os_user = COALESCE(?, os_user),
          client_version = COALESCE(?, client_version),
          rejection_reason = NULL,
          updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(clientIp, clientIp, String(device_name || cleanHost), cleanHost, os_platform || null, os_user || null, client_version || null, existing.id);

    recordLanDeviceLog({
      deviceId: existing.device_id,
      deviceName: device_name || cleanHost,
      eventType: "join_request",
      severity: "info",
      ipAddress: clientIp,
      message: `تم تجديد طلب انضمام الجهاز (${device_name || cleanHost}) بانتظار موافقة المدير`,
    });

    broadcastLanEvent("device_join_request", {
      deviceId: existing.device_id,
      deviceName: device_name || cleanHost,
      ipAddress: clientIp,
      osPlatform: os_platform || "Desktop",
      clientVersion: client_version || "2.0.0-LAN",
      requestedAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      alreadyRegistered: false,
      status: "pending",
      deviceId: existing.device_id,
      message: "طلب الانضمام مسجل بالفعل وبانتظار موافقة مدير النظام.",
    });
    return;
  }

  // Enforce max device limit
  const approvedCount = (masterDb.prepare("SELECT COUNT(*) as c FROM lan_devices WHERE status = 'approved'").get() as any)?.c || 0;
  if (approvedCount >= Number(cfg.max_client_devices || 50)) {
    res.status(403).json({ error: "تم بلوغ الحد الأقصى للأجهزة الفرعية المسموح بها على الخادم الرئيسي" });
    return;
  }

  const newDeviceId = `DEV-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const autoApprove = Number(cfg.require_device_approval) === 0;
  const pairingToken = autoApprove ? crypto.randomBytes(16).toString("hex").toUpperCase() : null;
  const pairingExpires = autoApprove ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;

  masterDb.prepare(`
    INSERT INTO lan_devices (
      device_id, device_fingerprint, device_name, hostname, ip_address, last_ip,
      mac_address, os_platform, os_user, client_version, status, connection_status,
      pairing_token, pairing_expires_at, pairing_consumed, notes, registered_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'offline', ?, ?, 0, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
  `).run(
    newDeviceId,
    fingerprint,
    String(device_name || cleanHost),
    cleanHost,
    clientIp,
    clientIp,
    cleanMac,
    os_platform || "Desktop",
    os_user || null,
    client_version || "2.0.0-LAN",
    autoApprove ? "approved" : "pending",
    pairingToken,
    pairingExpires,
    notes || null
  );

  recordLanDeviceLog({
    deviceId: newDeviceId,
    deviceName: String(device_name || cleanHost),
    eventType: "join_request",
    severity: "info",
    ipAddress: clientIp,
    message: `طلب انضمام جهاز جديد: ${device_name || cleanHost} (${clientIp})`,
  });

  broadcastLanEvent("device_join_request", {
    deviceId: newDeviceId,
    deviceName: String(device_name || cleanHost),
    ipAddress: clientIp,
    osPlatform: os_platform || "Desktop",
    clientVersion: client_version || "2.0.0-LAN",
    requestedAt: new Date().toISOString(),
  });

  res.status(201).json({
    ok: true,
    status: autoApprove ? "approved" : "pending",
    deviceId: newDeviceId,
    pairingToken,
    message: autoApprove
      ? "تم اعتماد الجهاز تلقائياً وفق سياسة الخادم."
      : "تم إرسال طلب الانضمام إلى الجهاز الرئيسي وهو بانتظار موافقة المدير.",
  });
});

router.get("/lan/devices/pairing-status", (req, res) => {
  ensureLanTablesInitialized();
  const deviceId = String(req.query?.deviceId || "").trim().toUpperCase();
  const reqFingerprint = String(req.query?.fingerprint || "").trim();
  if (!deviceId) {
    res.status(400).json({ error: "معرف الجهاز مطلوب" });
    return;
  }

  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(deviceId) as any;
  if (!dev) {
    res.status(404).json({ status: "not_found", error: "الجهاز غير مسجل" });
    return;
  }

  if (reqFingerprint && dev.device_fingerprint && reqFingerprint !== String(dev.device_fingerprint)) {
    recordLanDeviceLog({
      deviceId,
      deviceName: dev.custom_name || dev.device_name,
      eventType: "security_alert",
      severity: "security",
      ipAddress: resolveClientIp(req),
      message: "رفض استعلام حالة الاقتران لاختلاف بصمة الجهاز",
    });
    res.status(403).json({ status: "forbidden", error: "بصمة الجهاز غير مطابقة للجهاز المسجل" });
    return;
  }

  const tokenNotExpired = !dev.pairing_expires_at || Date.parse(dev.pairing_expires_at) >= Date.now();
  const canRevealToken =
    dev.status === "approved" &&
    Boolean(dev.pairing_token) &&
    dev.pairing_consumed === 0 &&
    tokenNotExpired &&
    (!dev.device_fingerprint || !reqFingerprint || reqFingerprint === String(dev.device_fingerprint));

  res.json({
    ok: true,
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    status: dev.status,
    connectionStatus: dev.connection_status,
    rejectionReason: dev.rejection_reason || null,
    pairingExpiresAt: dev.pairing_expires_at || null,
    canCompletePairing: canRevealToken,
    pairingToken: canRevealToken ? dev.pairing_token : null,
  });
});

router.post("/lan/devices/verify-pair", (req, res) => {
  ensureLanTablesInitialized();
  const { device_id, pairing_token, device_fingerprint } = req.body || {};
  const cleanId = String(device_id || "").trim().toUpperCase();
  const cleanToken = String(pairing_token || "").trim().toUpperCase();
  const cleanFingerprint = String(device_fingerprint || "").trim();

  if (!cleanId || !cleanToken) {
    res.status(400).json({ error: "معرف الجهاز ورمز الاقتران مطلوبان" });
    return;
  }

  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(cleanId) as any;
  if (!dev) {
    res.status(404).json({ error: "الجهاز غير مسجل" });
    return;
  }
  if (dev.status !== "approved") {
    res.status(403).json({ error: "الجهاز غير معتمد حالياً" });
    return;
  }
  if (cleanFingerprint && dev.device_fingerprint && cleanFingerprint !== String(dev.device_fingerprint)) {
    recordLanDeviceLog({
      deviceId: cleanId,
      deviceName: dev.custom_name || dev.device_name,
      eventType: "security_alert",
      severity: "security",
      ipAddress: resolveClientIp(req),
      message: "رفض إتمام الاقتران لاختلاف بصمة الجهاز عن الطلب الأصلي",
    });
    res.status(403).json({ error: "بصمة الجهاز غير مطابقة للجهاز المعتمد" });
    return;
  }
  if (dev.pairing_consumed === 1 || !dev.pairing_token || String(dev.pairing_token).toUpperCase() !== cleanToken) {
    recordLanDeviceLog({
      deviceId: cleanId,
      deviceName: dev.custom_name || dev.device_name,
      eventType: "security_alert",
      severity: "security",
      ipAddress: resolveClientIp(req),
      message: "محاولة استخدام رمز اقتران منتهي أو مستخدم مسبقاً",
    });
    res.status(403).json({ error: "رمز الاقتران غير صالح أو تم استخدامه مسبقاً" });
    return;
  }
  if (dev.pairing_expires_at && Date.parse(dev.pairing_expires_at) < Date.now()) {
    res.status(403).json({ error: "انتهت صلاحية رمز الاقتران المؤقت، يرجى طلب تجديد الاعتماد من المدير" });
    return;
  }

  // Generate persistent device secret (plaintext returned ONCE, SHA-256 hash stored on server)
  const deviceSecret = crypto.randomBytes(24).toString("hex");
  const secretHash = hashDeviceSecret(deviceSecret);
  const clientIp = resolveClientIp(req);

  // Immediately consume & wipe one-time pairing token
  masterDb.prepare(`
    UPDATE lan_devices
    SET pairing_token = NULL,
        pairing_consumed = 1,
        device_secret_hash = ?,
        connection_status = 'online',
        ip_address = ?,
        last_ip = ?,
        last_seen_at = datetime('now', 'localtime'),
        updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(secretHash, clientIp, clientIp, dev.id);

  recordLanDeviceLog({
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    eventType: "paired",
    severity: "info",
    ipAddress: clientIp,
    message: `تم إتمام الاقتران الآمن للجهاز (${dev.custom_name || dev.device_name}) وإلغاء الرمز المؤقت`,
  });

  broadcastLanEvent("device_online", {
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    ipAddress: clientIp,
  });

  res.json({
    ok: true,
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    deviceSecret,
    message: "تم ربط الجهاز بالخادم الرئيسي بنجاح!",
  });
});

// ── 6. Periodic Client Heartbeat ──────────────────────────────────────────
router.post("/lan/devices/heartbeat", (req, res) => {
  ensureLanTablesInitialized();
  const cfg = getLanServerConfig();
  const deviceId = String(req.body?.device_id || req.headers["x-lan-device-id"] || "").trim().toUpperCase();
  const deviceSecret = String(req.body?.device_secret || req.headers["x-lan-device-secret"] || "").trim();
  const authHeader = req.headers?.authorization;
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const sessionInfo = bearerToken ? getSessionInfo(bearerToken) : undefined;
  const clientIp = resolveClientIp(req);

  if (!deviceId) {
    res.json({
      ok: true,
      serverOnline: true,
      maintenanceMode: Boolean(cfg.maintenance_mode),
      connectionState: cfg.maintenance_mode ? "server_maintenance" : "connected",
      heartbeatIntervalSec: cfg.heartbeat_interval_sec || 15,
    });
    return;
  }

  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(deviceId) as any;
  if (!dev) {
    res.status(404).json({
      ok: false,
      connectionState: "device_not_approved",
      error: "الجهاز غير مسجل في قاعدة بيانات الخادم الرئيسي",
    });
    return;
  }

  // Verify device secret strictly whenever one was issued
  if (dev.device_secret_hash && (!deviceSecret || hashDeviceSecret(deviceSecret) !== dev.device_secret_hash)) {
    recordLanDeviceLog({
      deviceId,
      deviceName: dev.custom_name || dev.device_name,
      eventType: "security_alert",
      severity: "security",
      ipAddress: clientIp,
      message: deviceSecret ? "محاولة نبض اتصال برمز جهاز غير مطابق!" : "محاولة نبض اتصال بدون تقديم رمز التحقق للجهاز!",
    });
    res.status(403).json({
      ok: false,
      connectionState: "device_revoked",
      error: "فشل التحقق من هوية الجهاز",
    });
    return;
  }

  if (dev.status === "revoked") {
    res.status(403).json({
      ok: false,
      connectionState: "device_revoked",
      error: "تم إلغاء اعتماد هذا الجهاز من قبل المدير",
    });
    return;
  }

  if (dev.status === "disabled") {
    res.status(403).json({
      ok: false,
      connectionState: "device_not_approved",
      error: "هذا الجهاز معطل مؤقتاً من لوحة إدارة الأجهزة",
    });
    return;
  }

  if (dev.status === "pending" || dev.status === "rejected") {
    res.status(403).json({
      ok: false,
      connectionState: "device_not_approved",
      status: dev.status,
      error: dev.status === "rejected" ? "تم رفض طلب انضمام هذا الجهاز" : "الجهاز بانتظار موافقة المدير",
    });
    return;
  }

  // Check if user's session on this device was explicitly revoked by admin
  let sessionRevoked = false;
  if (bearerToken) {
    const sessRow = masterDb.prepare("SELECT status FROM lan_device_sessions WHERE token = ?").get(bearerToken) as any;
    if (sessRow && sessRow.status === "revoked") {
      sessionRevoked = true;
    } else if (!sessionInfo) {
      sessionRevoked = true;
    } else {
      try {
        masterDb.prepare("UPDATE lan_device_sessions SET last_activity_at = datetime('now', 'localtime'), ip_address = ? WHERE token = ? AND status = 'active'").run(clientIp, bearerToken);
      } catch {}
    }
  }

  let currentUsername: string | null = dev.current_username;
  let currentUserName: string | null = dev.current_user_name;
  let currentUserId: number | null = dev.current_user_id;

  if (sessionInfo?.userId && !sessionRevoked) {
    const uRow = masterDb.prepare("SELECT id, username, name FROM users WHERE id = ?").get(sessionInfo.userId) as any;
    if (uRow) {
      currentUserId = uRow.id;
      currentUsername = uRow.username;
      currentUserName = uRow.name;
    }
  } else if (!bearerToken || sessionRevoked) {
    currentUserId = null;
    currentUsername = null;
    currentUserName = null;
  }

  const prevConnStatus = dev.connection_status;
  masterDb.prepare(`
    UPDATE lan_devices
    SET connection_status = 'online',
        ip_address = ?,
        last_ip = ?,
        current_user_id = ?,
        current_username = ?,
        current_user_name = ?,
        last_seen_at = datetime('now', 'localtime'),
        updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(clientIp, clientIp, currentUserId, currentUsername, currentUserName, dev.id);

  if (prevConnStatus !== "online") {
    broadcastLanEvent("device_online", {
      deviceId: dev.device_id,
      deviceName: dev.custom_name || dev.device_name,
      ipAddress: clientIp,
      currentUser: currentUserName || currentUsername,
    });
  }

  res.json({
    ok: true,
    serverOnline: true,
    maintenanceMode: Boolean(cfg.maintenance_mode),
    connectionState: cfg.maintenance_mode
      ? "server_maintenance"
      : sessionRevoked
      ? "authentication_required"
      : "connected",
    sessionRevoked,
    heartbeatIntervalSec: cfg.heartbeat_interval_sec || 15,
    serverTime: new Date().toISOString(),
  });
});

// ── 7. Admin Device Management Dashboard Endpoints ─────────────────────────
router.get("/lan/devices", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  ensureLanTablesInitialized();
  const devices = masterDb.prepare(`
    SELECT d.*,
           (SELECT COUNT(*) FROM lan_device_sessions s WHERE s.device_id = d.device_id AND s.status = 'active') as active_sessions_count
    FROM lan_devices d
    ORDER BY
      CASE WHEN d.status = 'pending' THEN 0 WHEN d.connection_status = 'online' THEN 1 ELSE 2 END,
      d.id DESC
  `).all() as any[];

  const totalRegistered = devices.filter((d) => d.status !== "rejected").length;
  const onlineNow = devices.filter((d) => d.status === "approved" && d.connection_status === "online").length;
  const offlineCount = devices.filter((d) => d.status === "approved" && d.connection_status !== "online").length;
  const pendingApproval = devices.filter((d) => d.status === "pending").length;
  const disabledCount = devices.filter((d) => d.status === "disabled" || d.status === "revoked").length;
  const activeSessions = (masterDb.prepare("SELECT COUNT(*) as c FROM lan_device_sessions WHERE status = 'active'").get() as any)?.c || 0;

  // Attach user history for each device without leaking tokens
  const safeDevices = devices.map(({ device_secret_hash, ...rest }) => rest);

  res.json({
    stats: {
      totalRegistered,
      onlineNow,
      offlineCount,
      pendingApproval,
      disabledCount,
      activeSessions,
    },
    devices: safeDevices,
  });
});

router.get("/lan/devices/:deviceId/details", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const devId = String(req.params.deviceId || "").trim().toUpperCase();
  const device = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(devId) as any;
  if (!device) {
    res.status(404).json({ error: "الجهاز غير موجود" });
    return;
  }

  const sessionsHistory = masterDb.prepare(`
    SELECT id, device_id, user_id, username, user_name, ip_address, login_at, last_activity_at, logout_at, status
    FROM lan_device_sessions
    WHERE UPPER(device_id) = ?
    ORDER BY id DESC
    LIMIT 50
  `).all(devId);

  const logs = masterDb.prepare(`
    SELECT * FROM lan_device_logs
    WHERE UPPER(device_id) = ?
    ORDER BY id DESC
    LIMIT 100
  `).all(devId);

  const { device_secret_hash, ...safeDevice } = device;
  res.json({
    device: safeDevice,
    sessionsHistory,
    logs,
  });
});

router.post("/lan/devices/:deviceId/approve", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const devId = String(req.params.deviceId || "").trim().toUpperCase();
  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(devId) as any;
  if (!dev) {
    res.status(404).json({ error: "الجهاز غير موجود" });
    return;
  }

  const cfg = getLanServerConfig();
  const approvedCount = (masterDb.prepare("SELECT COUNT(*) as c FROM lan_devices WHERE status = 'approved' AND UPPER(device_id) != ?").get(devId) as any)?.c || 0;
  if (approvedCount >= Number(cfg.max_client_devices || 50)) {
    res.status(403).json({ error: "تم الوصول إلى الحد الأقصى للأجهزة المصرح بها" });
    return;
  }

  // Generate short-lived one-time pairing token (valid 15 mins)
  const pairingToken = crypto.randomBytes(6).toString("hex").toUpperCase();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  masterDb.prepare(`
    UPDATE lan_devices
    SET status = 'approved',
        pairing_token = ?,
        pairing_expires_at = ?,
        pairing_consumed = 0,
        rejection_reason = NULL,
        approved_at = COALESCE(approved_at, datetime('now', 'localtime')),
        approved_by = ?,
        updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(pairingToken, expiresAt, user.name || user.username, dev.id);

  recordLanDeviceLog({
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    eventType: "approved",
    severity: "info",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `تمت الموافقة على انضمام الجهاز (${dev.custom_name || dev.device_name}) بواسطة ${user.name || user.username} وإصدار رمز اقتران مؤقت`,
  });

  broadcastLanEvent("device_approved", {
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    pairingToken,
  }, dev.device_id);

  recordAuditLog({
    userId: user.id,
    userName: user.name || user.username,
    action: `اعتماد جهاز فرعي: ${dev.device_id}`,
    actionType: "approve",
    entityType: "lan_device",
    entityId: dev.id,
    deviceName: dev.custom_name || dev.device_name,
    ipAddress: resolveClientIp(req),
    module: "lan",
    details: `تمت الموافقة على الجهاز ${dev.device_name}`,
  });

  res.json({
    ok: true,
    deviceId: dev.device_id,
    pairingToken,
    expiresAt,
    message: "تمت الموافقة على الجهاز وإصدار رمز اقتران مؤقت آمن (يُلغى تلقائياً بعد إتمام الربط).",
  });
});

router.post("/lan/devices/:deviceId/reject", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const devId = String(req.params.deviceId || "").trim().toUpperCase();
  const reason = String(req.body?.reason || "لم تتم الموافقة على انضمام هذا الجهاز من قبل مدير النظام").trim();
  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(devId) as any;
  if (!dev) {
    res.status(404).json({ error: "الجهاز غير موجود" });
    return;
  }

  masterDb.prepare(`
    UPDATE lan_devices
    SET status = 'rejected',
        connection_status = 'offline',
        pairing_token = NULL,
        pairing_consumed = 1,
        rejection_reason = ?,
        updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(reason, dev.id);

  recordLanDeviceLog({
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    eventType: "rejected",
    severity: "warning",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `تم رفض انضمام الجهاز (${dev.custom_name || dev.device_name}) بواسطة ${user.name || user.username}`,
  });

  broadcastLanEvent("device_rejected", {
    deviceId: dev.device_id,
    reason,
  }, dev.device_id);

  res.json({ ok: true, message: "تم رفض طلب الانضمام وإشعار الجهاز الفرعي." });
});

router.put("/lan/devices/:deviceId/rename", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const devId = String(req.params.deviceId || "").trim().toUpperCase();
  const customName = String(req.body?.custom_name || req.body?.name || "").trim();
  if (!customName) {
    res.status(400).json({ error: "يرجى إدخال الاسم الجديد للجهاز" });
    return;
  }

  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(devId) as any;
  if (!dev) {
    res.status(404).json({ error: "الجهاز غير موجود" });
    return;
  }

  masterDb.prepare("UPDATE lan_devices SET custom_name = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(customName, dev.id);

  recordLanDeviceLog({
    deviceId: dev.device_id,
    deviceName: customName,
    eventType: "renamed",
    severity: "info",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `تغيير اسم الجهاز من (${dev.custom_name || dev.device_name}) إلى (${customName})`,
  });

  res.json({ ok: true, customName });
});

function terminateSessionsForDevice(devId: string): number {
  const active = masterDb.prepare("SELECT token FROM lan_device_sessions WHERE UPPER(device_id) = ? AND status = 'active'").all(devId) as Array<{ token: string }>;
  for (const row of active) {
    deleteSession(row.token);
  }
  const info = masterDb.prepare(`
    UPDATE lan_device_sessions
    SET status = 'revoked', logout_at = datetime('now', 'localtime')
    WHERE UPPER(device_id) = ? AND status = 'active'
  `).run(devId);
  return Number(info?.changes || 0);
}

router.post("/lan/devices/:deviceId/disable", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const devId = String(req.params.deviceId || "").trim().toUpperCase();
  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(devId) as any;
  if (!dev) {
    res.status(404).json({ error: "الجهاز غير موجود" });
    return;
  }

  const closedSessions = terminateSessionsForDevice(devId);
  masterDb.prepare(`
    UPDATE lan_devices
    SET status = 'disabled',
        connection_status = 'offline',
        current_user_id = NULL,
        current_username = NULL,
        current_user_name = NULL,
        updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(dev.id);

  recordLanDeviceLog({
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    eventType: "disabled",
    severity: "warning",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `تم تعطيل الجهاز (${dev.custom_name || dev.device_name}) وإنهاء ${closedSessions} جلسة نشطة مع الحفاظ الكامل على البيانات والمعاملات التاريخية`,
  });

  broadcastLanEvent("device_disabled", { deviceId: dev.device_id }, dev.device_id);
  res.json({ ok: true, closedSessions, message: "تم تعطيل الجهاز وإغلاق جلساته مع بقاء كافة المعاملات محفوظة." });
});

router.post("/lan/devices/:deviceId/enable", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const devId = String(req.params.deviceId || "").trim().toUpperCase();
  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(devId) as any;
  if (!dev) {
    res.status(404).json({ error: "الجهاز غير موجود" });
    return;
  }

  masterDb.prepare("UPDATE lan_devices SET status = 'approved', updated_at = datetime('now', 'localtime') WHERE id = ?").run(dev.id);

  recordLanDeviceLog({
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    eventType: "enabled",
    severity: "info",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `تم إعادة تفعيل الجهاز (${dev.custom_name || dev.device_name}) للسماح بالاتصال`,
  });

  broadcastLanEvent("device_enabled", { deviceId: dev.device_id }, dev.device_id);
  res.json({ ok: true, message: "تم إعادة تفعيل الجهاز بنجاح." });
});

router.post("/lan/devices/:deviceId/revoke", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const devId = String(req.params.deviceId || "").trim().toUpperCase();
  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(devId) as any;
  if (!dev) {
    res.status(404).json({ error: "الجهاز غير موجود" });
    return;
  }

  const closedSessions = terminateSessionsForDevice(devId);
  masterDb.prepare(`
    UPDATE lan_devices
    SET status = 'revoked',
        connection_status = 'offline',
        device_secret_hash = NULL,
        pairing_token = NULL,
        pairing_consumed = 1,
        current_user_id = NULL,
        current_username = NULL,
        current_user_name = NULL,
        updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(dev.id);

  recordLanDeviceLog({
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    eventType: "revoked",
    severity: "security",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `تم إلغاء اعتماد الجهاز (${dev.custom_name || dev.device_name}) وإنهاء ${closedSessions} جلسة فوراً`,
  });

  broadcastLanEvent("device_revoked", { deviceId: dev.device_id }, dev.device_id);
  res.json({ ok: true, closedSessions, message: "تم إلغاء اعتماد الجهاز وإنهاء جلساته فوراً." });
});

router.post("/lan/devices/:deviceId/terminate-session", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const devId = String(req.params.deviceId || "").trim().toUpperCase();
  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(devId) as any;
  if (!dev) {
    res.status(404).json({ error: "الجهاز غير موجود" });
    return;
  }

  const closedSessions = terminateSessionsForDevice(devId);
  masterDb.prepare(`
    UPDATE lan_devices
    SET current_user_id = NULL, current_username = NULL, current_user_name = NULL, updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(dev.id);

  recordLanDeviceLog({
    deviceId: dev.device_id,
    deviceName: dev.custom_name || dev.device_name,
    eventType: "session_revoked",
    severity: "security",
    userId: user.id,
    username: user.username,
    ipAddress: resolveClientIp(req),
    message: `تم إنهاء جلسة المستخدم على الجهاز (${dev.custom_name || dev.device_name}) عن بُعد`,
  });

  broadcastLanEvent("session_revoked", { deviceId: dev.device_id }, dev.device_id);
  res.json({ ok: true, closedSessions, message: "تم إنهاء جلسة المستخدم على الجهاز عن بُعد بنجاح." });
});

router.post("/lan/devices/:deviceId/ping", async (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  const devId = String(req.params.deviceId || "").trim().toUpperCase();
  const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(devId) as any;
  if (!dev) {
    res.status(404).json({ error: "الجهاز غير موجود" });
    return;
  }

  const targetIp = dev.ip_address || dev.last_ip;
  const probe = targetIp ? await probeManualNetworkHost(targetIp) : { reachable: false };
  const isOnlineByHeartbeat =
    dev.last_seen_at && Date.now() - Date.parse(String(dev.last_seen_at).replace(" ", "T")) < 45000;

  const online = Boolean(probe.reachable || isOnlineByHeartbeat);
  masterDb.prepare(`
    UPDATE lan_devices
    SET connection_status = ?, updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(online ? "online" : "offline", dev.id);

  res.json({
    ok: true,
    online,
    reachableViaTcp: Boolean(probe.reachable),
    lastSeenAt: dev.last_seen_at,
  });
});

// ── 8. Monitoring Logs ────────────────────────────────────────────────────
router.get("/lan/logs", (req, res) => {
  const user = requireLanAdmin(req, res);
  if (!user) return;

  ensureLanTablesInitialized();
  const severity = String(req.query?.severity || "").trim();
  const deviceId = String(req.query?.deviceId || "").trim();
  let sql = "SELECT * FROM lan_device_logs WHERE 1=1";
  const params: any[] = [];
  if (severity && severity !== "all") {
    sql += " AND severity = ?";
    params.push(severity);
  }
  if (deviceId) {
    sql += " AND UPPER(device_id) = ?";
    params.push(deviceId.toUpperCase());
  }
  sql += " ORDER BY id DESC LIMIT 200";
  const logs = masterDb.prepare(sql).all(...params);
  res.json(logs);
});

// ── 9. Lightweight OmniFly Pro Client Package Distribution ────────────────
router.get("/lan/client/download-package", (req, res) => {
  ensureLanTablesInitialized();
  const cfg = getLanServerConfig();
  const primaryIp = getPrimaryLanIp();
  const port = Number(process.env.ELECTRON_WORKER_PORT || process.env.PORT || cfg.listen_port || 3000);
  const proto = req.protocol === "https" ? "https" : "http";
  const serverUrl = `${proto}://${primaryIp}:${port}`;
  const deviceId = typeof req.query?.deviceId === "string" ? req.query.deviceId.trim().toUpperCase() : "";
  const format = String(req.query?.format || "json").toLowerCase();

  let pairingToken = "";
  let deviceName = "OmniFly Client Workstation";
  if (deviceId) {
    const dev = masterDb.prepare("SELECT * FROM lan_devices WHERE UPPER(device_id) = ?").get(deviceId) as any;
    if (!dev || dev.status !== "approved") {
      res.status(403).json({ error: "لا يمكن تنزيل حزمة العميل قبل موافقة المدير واعتماد الجهاز" });
      return;
    }
    pairingToken = dev.pairing_consumed === 0 && dev.pairing_token ? dev.pairing_token : "";
    deviceName = dev.custom_name || dev.device_name;
  }

  const clientUrl = `${serverUrl}/client${deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : ""}`;

  if (format === "bat" || format === "windows") {
    const batScript = `@echo off
chcp 65001 >nul
title OmniFly Pro Client Launcher
echo ========================================================
echo   OmniFly Pro Client - Thin Network Terminal
echo   Main Server: ${cfg.server_name}
echo   Server Address: ${serverUrl}
echo   Security Mode: Central Server Only (No Local DB)
echo ========================================================
echo.
echo Starting OmniFly Pro Client...
if exist "%LOCALAPPDATA%\\Programs\\OmniFlyPro\\OmniFly Pro.exe" (
  start "" "%LOCALAPPDATA%\\Programs\\OmniFlyPro\\OmniFly Pro.exe" --client --server="${serverUrl}"${deviceId ? ` --device-id="${deviceId}"` : ""}
) else (
  start "" "${clientUrl}"
)
exit /b 0
`;
    res.setHeader("Content-Type", "application/octet-stream; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="OmniFly-Pro-Client-${deviceId || "Launcher"}.bat"`);
    res.send(batScript);
    return;
  }

  if (format === "sh" || format === "linux" || format === "mac") {
    const shScript = `#!/usr/bin/env bash
# OmniFly Pro Client - Lightweight Network Terminal
# Connects exclusively to Main Server: ${serverUrl}
SERVER_URL="${clientUrl}"
echo "Connecting to OmniFly Pro Main Server at $SERVER_URL ..."
if command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$SERVER_URL"
elif command -v open >/dev/null 2>&1; then
  open "$SERVER_URL"
else
  echo "Open in browser or Electron Client: $SERVER_URL"
fi
`;
    res.setHeader("Content-Type", "application/x-sh; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="omnifly-pro-client-${deviceId || "launcher"}.sh"`);
    res.send(shScript);
    return;
  }

  const pkg = {
    app: "OmniFly Pro Client",
    version: cfg.system_version || "2.0.0-LAN",
    architecture: "Thin Client (Zero Local Database - Central Main Server Only)",
    server: {
      serverName: cfg.server_name,
      serverUuid: cfg.server_uuid,
      hostName: cfg.host_name,
      ipAddress: primaryIp,
      port,
      serverUrl,
      clientPortalUrl: clientUrl,
    },
    device: {
      deviceId: deviceId || null,
      deviceName,
      pairingToken: pairingToken || null,
    },
    securityNotice: "يتصل هذا التطبيق بالخادم الرئيسي عبر الشبكة المحلية ولا يحتوي على قاعدة بيانات أو ملفات النظام الأساسية.",
  };

  if (req.query?.download === "1") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="omnifly-client-config-${deviceId || "lan"}.json"`);
  }
  res.json(pkg);
});

export default router;
