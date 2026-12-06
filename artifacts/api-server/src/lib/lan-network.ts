import os from "node:os";
import net from "node:net";
import dgram from "node:dgram";
import crypto from "node:crypto";
import { exec } from "node:child_process";
import type { Response, Request, NextFunction } from "express";
import { masterDb } from "./sqlite";
import {
  ensureLanTablesInitialized,
  getLanServerConfig,
  recordLanDeviceLog,
} from "./lan-schema";
import { logger } from "./logger";

export const LAN_DISCOVERY_UDP_PORT = 41234;
export const LAN_CLIENT_AGENT_PORT = 34567;

export interface LocalNetworkInterfaceInfo {
  name: string;
  address: string;
  netmask: string;
  mac: string;
  cidr: string | null;
  isVirtual: boolean;
  isPrimaryCandidate: boolean;
}

export function getLocalNetworkInterfaces(): LocalNetworkInterfaceInfo[] {
  const raw = os.networkInterfaces();
  const list: LocalNetworkInterfaceInfo[] = [];

  for (const [name, addrs] of Object.entries(raw)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      const lowName = name.toLowerCase();
      const isVirtual =
        lowName.includes("docker") ||
        lowName.includes("veth") ||
        lowName.includes("vmnet") ||
        lowName.includes("vbox") ||
        lowName.includes("virbr") ||
        lowName.includes("wsl") ||
        lowName.includes("tailscale") ||
        addr.address.startsWith("169.254.");
      const isPrivateLan =
        addr.address.startsWith("192.168.") ||
        addr.address.startsWith("10.") ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address);

      list.push({
        name,
        address: addr.address,
        netmask: addr.netmask,
        mac: (addr.mac || "").toUpperCase(),
        cidr: addr.cidr || null,
        isVirtual,
        isPrimaryCandidate: !isVirtual && isPrivateLan,
      });
    }
  }

  return list.sort((a, b) => {
    if (a.isPrimaryCandidate !== b.isPrimaryCandidate) return a.isPrimaryCandidate ? -1 : 1;
    if (a.isVirtual !== b.isVirtual) return a.isVirtual ? 1 : -1;
    return a.address.localeCompare(b.address);
  });
}

export function getPrimaryLanIp(): string {
  const cfg = getLanServerConfig();
  if (cfg.advertised_ip && cfg.advertised_ip.trim()) {
    return cfg.advertised_ip.trim();
  }
  const ifaces = getLocalNetworkInterfaces();
  const primary = ifaces.find((i) => i.isPrimaryCandidate) || ifaces.find((i) => !i.isVirtual) || ifaces[0];
  return primary?.address || "127.0.0.1";
}

// ── Real-Time SSE Clients Hub (Multi-Device Sync & Admin Alerts) ───────────
interface SseSubscriber {
  id: string;
  res: Response;
  role: "admin" | "client" | "all";
  deviceId?: string;
  userId?: number;
  connectedAt: number;
}

const sseSubscribers = new Map<string, SseSubscriber>();

export function registerLanSseClient(
  res: Response,
  meta: { role?: "admin" | "client" | "all"; deviceId?: string; userId?: number }
): string {
  const id = crypto.randomUUID();
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const sub: SseSubscriber = {
    id,
    res,
    role: meta.role || "all",
    deviceId: meta.deviceId,
    userId: meta.userId,
    connectedAt: Date.now(),
  };
  sseSubscribers.set(id, sub);

  try {
    res.write(`event: connected\ndata: ${JSON.stringify({ subscriberId: id, timestamp: new Date().toISOString() })}\n\n`);
  } catch {}

  const pingInterval = setInterval(() => {
    try {
      res.write(`event: ping\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
    } catch {
      clearInterval(pingInterval);
      sseSubscribers.delete(id);
    }
  }, 20000);

  res.on("close", () => {
    clearInterval(pingInterval);
    sseSubscribers.delete(id);
  });

  return id;
}

export function broadcastLanEvent(
  eventType: string,
  payload: Record<string, any>,
  targetDeviceId?: string
): void {
  const data = JSON.stringify({
    event: eventType,
    timestamp: new Date().toISOString(),
    ...payload,
  });
  for (const [id, sub] of sseSubscribers.entries()) {
    if (targetDeviceId && sub.deviceId && sub.deviceId !== targetDeviceId) {
      continue;
    }
    try {
      sub.res.write(`event: ${eventType}\ndata: ${data}\n\n`);
    } catch {
      sseSubscribers.delete(id);
    }
  }
}

export function getActiveSseSubscribersCount(): number {
  return sseSubscribers.size;
}

// ── TCP Probe & HTTP Client Probe Helpers ─────────────────────────────────
export function checkTcpPort(ip: string, port: number, timeoutMs = 450): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch {}
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    try {
      socket.connect(port, ip);
    } catch {
      finish(false);
    }
  });
}

async function probeOmniFlyClientHttp(ip: string, port = LAN_CLIENT_AGENT_PORT): Promise<{
  hasClientApp: boolean;
  hostname?: string;
  osPlatform?: string;
  osUser?: string;
  clientVersion?: string;
} | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 500);
    try {
      const resp = await fetch(`http://${ip}:${port}/omnifly-client/identity`, { signal: ctrl.signal });
      if (!resp.ok) return null;
      const json: any = await resp.json().catch(() => null);
      if (json && json.app === "OmniFlyProClient") {
        return {
          hasClientApp: true,
          hostname: json.hostname,
          osPlatform: json.osPlatform,
          osUser: json.osUser,
          clientVersion: json.clientVersion || "2.0.0",
        };
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {}
  return null;
}

function readOsArpTable(): Promise<Array<{ ip: string; mac: string }>> {
  return new Promise((resolve) => {
    const cmd = process.platform === "win32" ? "arp -a" : "arp -an";
    exec(cmd, { timeout: 2500 }, (err, stdout) => {
      if (err || !stdout) {
        resolve([]);
        return;
      }
      const results: Array<{ ip: string; mac: string }> = [];
      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        const ipMatch = line.match(/(\d{1,3}(?:\.\d{1,3}){3})/);
        const macMatch = line.match(/([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}/);
        if (ipMatch && macMatch) {
          const ip = ipMatch[1];
          const mac = macMatch[0].replace(/-/g, ":").toUpperCase();
          if (mac !== "FF:FF:FF:FF:FF:FF" && mac !== "00:00:00:00:00:00" && !ip.endsWith(".255")) {
            results.push({ ip, mac });
          }
        }
      }
      resolve(results);
    });
  });
}

// ── UDP LAN Beacon Listener (Zero-Config Server/Client Discovery) ─────────
let udpSocket: dgram.Socket | null = null;
let watchdogTimer: NodeJS.Timeout | null = null;
const udpDiscoveredPeers = new Map<string, {
  ip: string;
  hostname?: string;
  mac?: string;
  osPlatform?: string;
  osUser?: string;
  clientVersion?: string;
  clientPort?: number;
  lastSeenMs: number;
}>();

export function startLanNetworkServices(): void {
  ensureLanTablesInitialized();

  // Start UDP LAN Discovery Listener safely
  if (!udpSocket) {
    try {
      const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
      sock.on("error", (err) => {
        logger.warn({ err: err.message }, "[LAN Discovery] UDP socket notice (non-fatal)");
        try { sock.close(); } catch {}
        udpSocket = null;
      });
      sock.on("message", (msg, rinfo) => {
        try {
          const text = msg.toString("utf8").trim();
          const parsed = JSON.parse(text);
          if (parsed?.type === "OMNIFLY_DISCOVER_SERVER") {
            const cfg = getLanServerConfig();
            const reply = JSON.stringify({
              type: "OMNIFLY_SERVER_OFFER",
              serverUuid: cfg.server_uuid,
              serverName: cfg.server_name,
              hostname: cfg.host_name,
              ip: getPrimaryLanIp(),
              port: cfg.listen_port,
              systemVersion: cfg.system_version,
              requireApproval: Boolean(cfg.require_device_approval),
              maintenanceMode: Boolean(cfg.maintenance_mode),
            });
            const buf = Buffer.from(reply, "utf8");
            sock.send(buf, 0, buf.length, rinfo.port, rinfo.address, () => {});
          } else if (parsed?.type === "OMNIFLY_CLIENT_ANNOUNCE") {
            udpDiscoveredPeers.set(rinfo.address, {
              ip: rinfo.address,
              hostname: parsed.hostname || rinfo.address,
              mac: parsed.mac,
              osPlatform: parsed.osPlatform,
              osUser: parsed.osUser,
              clientVersion: parsed.clientVersion || "2.0.0",
              clientPort: parsed.clientPort || LAN_CLIENT_AGENT_PORT,
              lastSeenMs: Date.now(),
            });
          }
        } catch {}
      });
      sock.bind(LAN_DISCOVERY_UDP_PORT, () => {
        try { sock.setBroadcast(true); } catch {}
        logger.info({ udpPort: LAN_DISCOVERY_UDP_PORT }, "[LAN Discovery] UDP beacon active");
      });
      udpSocket = sock;
    } catch (err: any) {
      logger.warn({ err: err?.message }, "[LAN Discovery] Could not bind UDP discovery socket");
    }
  }

  // Start Heartbeat Watchdog every 15 seconds to detect offline registered devices
  if (!watchdogTimer) {
    watchdogTimer = setInterval(() => {
      try {
        const cfg = getLanServerConfig();
        const timeoutSec = Math.max(30, Number(cfg.heartbeat_interval_sec || 15) * 3);
        const staleDevices = masterDb.prepare(`
          SELECT device_id, device_name, custom_name, ip_address
          FROM lan_devices
          WHERE status = 'approved'
            AND connection_status = 'online'
            AND last_seen_at IS NOT NULL
            AND (strftime('%s', 'now', 'localtime') - strftime('%s', last_seen_at)) > ?
        `).all(timeoutSec) as any[];

        for (const dev of staleDevices) {
          masterDb.prepare(`
            UPDATE lan_devices
            SET connection_status = 'offline', updated_at = datetime('now', 'localtime')
            WHERE device_id = ?
          `).run(dev.device_id);
          recordLanDeviceLog({
            deviceId: dev.device_id,
            deviceName: dev.custom_name || dev.device_name,
            eventType: "offline",
            severity: "warning",
            ipAddress: dev.ip_address,
            message: `تم اكتشاف انقطاع الاتصال بالجهاز الفرعي (${dev.custom_name || dev.device_name}) لعدم استجابة نبض الاتصال (Heartbeat)`,
          });
          broadcastLanEvent("device_offline", {
            deviceId: dev.device_id,
            deviceName: dev.custom_name || dev.device_name,
          });
        }
      } catch {}
    }, 15000);
    if (typeof watchdogTimer.unref === "function") {
      watchdogTimer.unref();
    }
  }
}

export function stopLanNetworkServices(): void {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
  if (udpSocket) {
    try { udpSocket.close(); } catch {}
    udpSocket = null;
  }
}

export async function scanLocalNetworkDevices(options?: { quick?: boolean }): Promise<any[]> {
  ensureLanTablesInitialized();
  const cfg = getLanServerConfig();

  // Trigger UDP broadcast ping for any running OmniFly Pro Clients on LAN
  if (udpSocket) {
    try {
      const probePayload = Buffer.from(JSON.stringify({
        type: "OMNIFLY_SERVER_PROBE",
        serverUuid: cfg.server_uuid,
        serverIp: getPrimaryLanIp(),
        serverPort: cfg.listen_port,
      }), "utf8");
      udpSocket.send(probePayload, 0, probePayload.length, LAN_DISCOVERY_UDP_PORT, "255.255.255.255", () => {});
    } catch {}
  }

  // Collect ARP peers + registered devices + local interfaces
  const arpEntries = await readOsArpTable();
  const registeredRows = masterDb.prepare("SELECT * FROM lan_devices").all() as any[];
  const byIp = new Map<string, any>();

  for (const iface of getLocalNetworkInterfaces()) {
    if (iface.isPrimaryCandidate) {
      byIp.set(iface.address, {
        ip: iface.address,
        mac: iface.mac,
        hostname: os.hostname(),
        osPlatform: `${os.platform()} (${os.arch()})`,
        source: "main_server_interface",
      });
    }
  }

  for (const entry of arpEntries) {
    if (!byIp.has(entry.ip)) {
      byIp.set(entry.ip, {
        ip: entry.ip,
        mac: entry.mac,
        hostname: entry.ip,
        source: "arp_table",
      });
    }
  }

  for (const [ip, peer] of udpDiscoveredPeers.entries()) {
    byIp.set(ip, {
      ...(byIp.get(ip) || {}),
      ...peer,
      source: "udp_beacon",
    });
  }

  for (const reg of registeredRows) {
    const ip = reg.ip_address || reg.last_ip;
    if (ip && !byIp.has(ip)) {
      byIp.set(ip, {
        ip,
        mac: reg.mac_address,
        hostname: reg.hostname || reg.device_name,
        osPlatform: reg.os_platform,
        osUser: reg.os_user,
        clientVersion: reg.client_version,
        source: "registered_registry",
      });
    }
  }

  // Probe candidate IPs concurrently in bounded batches (fast non-blocking check)
  const candidates = Array.from(byIp.values()).slice(0, options?.quick ? 24 : 64);
  const results: any[] = [];

  for (let i = 0; i < candidates.length; i += 8) {
    const batch = candidates.slice(i, i + 8);
    const batchRes = await Promise.all(
      batch.map(async (c) => {
        const clientProbe = await probeOmniFlyClientHttp(c.ip, c.clientPort || LAN_CLIENT_AGENT_PORT);
        const tcpClientPortOpen = clientProbe ? true : await checkTcpPort(c.ip, LAN_CLIENT_AGENT_PORT, 280);
        const tcpCommonOpen = tcpClientPortOpen || (await checkTcpPort(c.ip, 445, 220)) || (await checkTcpPort(c.ip, 22, 220)) || (await checkTcpPort(c.ip, Number(cfg.listen_port || 3000), 220));

        const matchedReg = registeredRows.find(
          (r) =>
            (c.mac && r.mac_address && String(r.mac_address).toUpperCase() === String(c.mac).toUpperCase()) ||
            (c.ip && (r.ip_address === c.ip || r.last_ip === c.ip))
        );

        const hasClientApp = Boolean(clientProbe?.hasClientApp || tcpClientPortOpen || (matchedReg && matchedReg.connection_status === "online"));
        const isOnline = Boolean(hasClientApp || tcpCommonOpen || (matchedReg && matchedReg.connection_status === "online"));
        const nodeKey = (c.mac && c.mac !== "00:00:00:00:00:00") ? `${c.mac}|${c.ip}` : c.ip;
        const hostname = clientProbe?.hostname || c.hostname || matchedReg?.hostname || c.ip;
        const osPlatform = clientProbe?.osPlatform || c.osPlatform || matchedReg?.os_platform || "غير محدد";
        const osUser = clientProbe?.osUser || c.osUser || matchedReg?.os_user || "";
        const clientVersion = clientProbe?.clientVersion || c.clientVersion || matchedReg?.client_version || (hasClientApp ? "2.0.0-LAN" : "غير مثبت");

        try {
          masterDb.prepare(`
            INSERT INTO lan_discovered_nodes (
              node_key, hostname, ip_address, mac_address, os_platform, os_user,
              client_version, has_client_app, client_port, is_registered, registered_device_id,
              status, discovery_source, last_seen_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
            ON CONFLICT(node_key) DO UPDATE SET
              hostname = excluded.hostname,
              ip_address = excluded.ip_address,
              mac_address = COALESCE(excluded.mac_address, lan_discovered_nodes.mac_address),
              os_platform = excluded.os_platform,
              os_user = COALESCE(NULLIF(excluded.os_user, ''), lan_discovered_nodes.os_user),
              client_version = excluded.client_version,
              has_client_app = excluded.has_client_app,
              is_registered = excluded.is_registered,
              registered_device_id = excluded.registered_device_id,
              status = excluded.status,
              discovery_source = excluded.discovery_source,
              last_seen_at = datetime('now', 'localtime')
          `).run(
            nodeKey,
            hostname,
            c.ip,
            c.mac || null,
            osPlatform,
            osUser || null,
            clientVersion,
            hasClientApp ? 1 : 0,
            LAN_CLIENT_AGENT_PORT,
            matchedReg ? 1 : 0,
            matchedReg?.device_id || null,
            isOnline ? "online" : "offline",
            c.source || "lan_scan"
          );
        } catch {}

        return {
          node_key: nodeKey,
          hostname,
          ip_address: c.ip,
          mac_address: c.mac || matchedReg?.mac_address || null,
          os_platform: osPlatform,
          os_user: osUser || null,
          client_version: clientVersion,
          has_client_app: hasClientApp,
          client_status: hasClientApp ? "مثبت ومتاح" : isOnline ? "شبكة متاحة (بدون عميل)" : "غير متصل / محجوب",
          is_registered: Boolean(matchedReg),
          registered_device_id: matchedReg?.device_id || null,
          registered_status: matchedReg?.status || null,
          status: isOnline ? "online" : "offline",
          discovery_source: c.source || "lan_scan",
          last_seen_at: matchedReg?.last_seen_at || new Date().toISOString(),
        };
      })
    );
    results.push(...batchRes);
  }

  return results;
}

export async function probeManualNetworkHost(hostOrIp: string, customPort?: number) {
  ensureLanTablesInitialized();
  const cleanHost = String(hostOrIp || "").trim();
  const targetPort = Number(customPort || LAN_CLIENT_AGENT_PORT);
  const clientProbe = await probeOmniFlyClientHttp(cleanHost, targetPort);
  const clientPortOpen = clientProbe ? true : await checkTcpPort(cleanHost, targetPort, 800);
  const port3000Open = await checkTcpPort(cleanHost, 3000, 600);
  const smbOpen = await checkTcpPort(cleanHost, 445, 500);
  const reachable = Boolean(clientProbe || clientPortOpen || port3000Open || smbOpen);

  const registeredRows = masterDb.prepare("SELECT * FROM lan_devices WHERE ip_address = ? OR hostname = ?").all(cleanHost, cleanHost) as any[];
  const matchedReg = registeredRows[0];

  const nodeKey = cleanHost;
  try {
    masterDb.prepare(`
      INSERT INTO lan_discovered_nodes (
        node_key, hostname, ip_address, os_platform, os_user, client_version,
        has_client_app, client_port, is_registered, registered_device_id,
        status, discovery_source, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual_probe', datetime('now', 'localtime'))
      ON CONFLICT(node_key) DO UPDATE SET
        hostname = excluded.hostname,
        has_client_app = excluded.has_client_app,
        status = excluded.status,
        last_seen_at = datetime('now', 'localtime')
    `).run(
      nodeKey,
      clientProbe?.hostname || cleanHost,
      cleanHost,
      clientProbe?.osPlatform || "Windows / Desktop",
      clientProbe?.osUser || null,
      clientProbe?.clientVersion || (clientPortOpen ? "2.0.0-LAN" : "غير مثبت"),
      clientProbe || clientPortOpen ? 1 : 0,
      targetPort,
      matchedReg ? 1 : 0,
      matchedReg?.device_id || null,
      reachable ? "online" : "offline"
    );
  } catch {}

  recordLanDeviceLog({
    deviceId: matchedReg?.device_id || null,
    deviceName: clientProbe?.hostname || cleanHost,
    eventType: "discovered",
    severity: reachable ? "info" : "warning",
    ipAddress: cleanHost,
    message: reachable
      ? `فحص يدوي ناجح للجهاز (${cleanHost}) عبر المنفذ ${targetPort}`
      : `فشل الوصول اليدوي إلى الجهاز (${cleanHost}) — قد يكون مغلقاً أو محجوباً بجدار الحماية`,
  });

  return {
    reachable,
    hasClientApp: Boolean(clientProbe || clientPortOpen),
    hostname: clientProbe?.hostname || matchedReg?.hostname || cleanHost,
    ip_address: cleanHost,
    os_platform: clientProbe?.osPlatform || matchedReg?.os_platform || "غير محدد",
    os_user: clientProbe?.osUser || matchedReg?.os_user || null,
    client_version: clientProbe?.clientVersion || (clientPortOpen ? "2.0.0-LAN" : "غير مثبت"),
    is_registered: Boolean(matchedReg),
    registered_device_id: matchedReg?.device_id || null,
  };
}

// ── Idempotency Guard & Real-Time Data Sync Broadcast Middleware ──────────
const idempotencyCache = new Map<string, { status: number; body: any; expiresAt: number }>();

export function lanIdempotencyAndSyncMiddleware(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method !== "POST" && method !== "PUT" && method !== "PATCH" && method !== "DELETE") {
    next();
    return;
  }

  const reqPath = req.originalUrl || req.url || "";

  // 1. Idempotency check to prevent duplicate financial/transaction records upon network reconnect
  const rawIdemKey = req.headers["x-idempotency-key"];
  const idemKey = typeof rawIdemKey === "string" && rawIdemKey.trim().length >= 8
    ? `${method}:${reqPath}:${rawIdemKey.trim()}`
    : "";

  if (idemKey) {
    const cached = idempotencyCache.get(idemKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader("X-Idempotency-Replay", "true");
      res.status(cached.status).json(cached.body);
      return;
    }

    const origJson = res.json.bind(res);
    res.json = ((body: any) => {
      if (res.statusCode < 400) {
        idempotencyCache.set(idemKey, {
          status: res.statusCode,
          body,
          expiresAt: Date.now() + 5 * 60 * 1000,
        });
        if (idempotencyCache.size > 1000) {
          const now = Date.now();
          for (const [k, v] of idempotencyCache.entries()) {
            if (v.expiresAt <= now) idempotencyCache.delete(k);
          }
        }
      }
      return origJson(body);
    }) as any;
  }

  // 2. Real-time Multi-Device Data Sync Broadcast via SSE on successful mutations
  const skipBroadcast =
    reqPath.startsWith("/api/lan/devices/heartbeat") ||
    reqPath.startsWith("/api/lan/discovery") ||
    reqPath.startsWith("/api/auth/me");

  if (!skipBroadcast) {
    res.on("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        const entityMatch = reqPath.match(/^\/api\/(?:travel\/)?([a-z0-9_-]+)/i);
        const entity = entityMatch ? entityMatch[1] : "system";
        const sourceDeviceId = typeof req.headers["x-lan-device-id"] === "string"
          ? req.headers["x-lan-device-id"]
          : undefined;
        broadcastLanEvent("data_sync", {
          entity,
          method,
          path: reqPath.split("?")[0],
          sourceDeviceId: sourceDeviceId || "MAIN-SERVER",
        });
      }
    });
  }

  next();
}
