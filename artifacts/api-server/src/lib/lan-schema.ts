import crypto from "node:crypto";
import os from "node:os";
import { masterDb, db } from "./sqlite";

export interface LanServerConfigRow {
  id: number;
  server_name: string;
  host_name: string;
  server_uuid: string;
  listen_port: number;
  advertised_ip: string;
  require_device_approval: number;
  auto_discover_enabled: number;
  maintenance_mode: number;
  heartbeat_interval_sec: number;
  max_client_devices: number;
  allow_http_lan: number;
  use_https_lan: number;
  system_version: string;
  started_at: string;
  updated_at: string;
}

let serverProcessStartTimeIso = new Date().toISOString();

export function getServerProcessStartTimeIso(): string {
  return serverProcessStartTimeIso;
}

export function resetServerProcessStartTimeIso(): void {
  serverProcessStartTimeIso = new Date().toISOString();
}

export function ensureLanTablesInitialized(): void {
  const targetDbs = [masterDb];
  if (db && db !== masterDb) {
    targetDbs.push(db);
  }

  for (const conn of targetDbs) {
    try {
      conn.exec(`
        CREATE TABLE IF NOT EXISTS lan_server_config (
          id INTEGER PRIMARY KEY DEFAULT 1,
          server_name TEXT NOT NULL DEFAULT 'OmniFly Pro Main Server',
          host_name TEXT,
          server_uuid TEXT NOT NULL,
          listen_port INTEGER NOT NULL DEFAULT 3000,
          advertised_ip TEXT DEFAULT '',
          require_device_approval INTEGER NOT NULL DEFAULT 1,
          auto_discover_enabled INTEGER NOT NULL DEFAULT 1,
          maintenance_mode INTEGER NOT NULL DEFAULT 0,
          heartbeat_interval_sec INTEGER NOT NULL DEFAULT 15,
          max_client_devices INTEGER NOT NULL DEFAULT 50,
          allow_http_lan INTEGER NOT NULL DEFAULT 1,
          use_https_lan INTEGER NOT NULL DEFAULT 0,
          system_version TEXT NOT NULL DEFAULT '2.0.0-LAN',
          started_at TEXT DEFAULT (datetime('now', 'localtime')),
          updated_at TEXT DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS lan_devices (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id TEXT NOT NULL UNIQUE,
          device_fingerprint TEXT,
          device_name TEXT NOT NULL,
          custom_name TEXT,
          hostname TEXT,
          ip_address TEXT,
          last_ip TEXT,
          mac_address TEXT,
          os_platform TEXT,
          os_user TEXT,
          client_version TEXT DEFAULT '1.0.0',
          status TEXT NOT NULL DEFAULT 'pending',
          connection_status TEXT NOT NULL DEFAULT 'offline',
          pairing_token TEXT,
          pairing_expires_at TEXT,
          pairing_consumed INTEGER NOT NULL DEFAULT 0,
          device_secret_hash TEXT,
          rejection_reason TEXT,
          current_user_id INTEGER,
          current_username TEXT,
          current_user_name TEXT,
          registered_at TEXT DEFAULT (datetime('now', 'localtime')),
          approved_at TEXT,
          approved_by TEXT,
          last_seen_at TEXT,
          notes TEXT,
          tenant_id INTEGER NOT NULL DEFAULT 1,
          created_at TEXT DEFAULT (datetime('now', 'localtime')),
          updated_at TEXT DEFAULT (datetime('now', 'localtime'))
        );

        CREATE INDEX IF NOT EXISTS idx_lan_devices_status ON lan_devices(status);
        CREATE INDEX IF NOT EXISTS idx_lan_devices_ip ON lan_devices(ip_address);
        CREATE INDEX IF NOT EXISTS idx_lan_devices_mac ON lan_devices(mac_address);

        CREATE TABLE IF NOT EXISTS lan_device_sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id TEXT NOT NULL,
          token TEXT NOT NULL UNIQUE,
          user_id INTEGER NOT NULL,
          username TEXT NOT NULL,
          user_name TEXT,
          ip_address TEXT,
          login_at TEXT DEFAULT (datetime('now', 'localtime')),
          last_activity_at TEXT DEFAULT (datetime('now', 'localtime')),
          logout_at TEXT,
          status TEXT NOT NULL DEFAULT 'active'
        );

        CREATE INDEX IF NOT EXISTS idx_lan_device_sessions_device ON lan_device_sessions(device_id, status);
        CREATE INDEX IF NOT EXISTS idx_lan_device_sessions_token ON lan_device_sessions(token);

        CREATE TABLE IF NOT EXISTS lan_device_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id TEXT,
          device_name TEXT,
          event_type TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'info',
          message TEXT NOT NULL,
          user_id INTEGER,
          username TEXT,
          ip_address TEXT,
          metadata_json TEXT,
          created_at TEXT DEFAULT (datetime('now', 'localtime'))
        );

        CREATE INDEX IF NOT EXISTS idx_lan_device_logs_device ON lan_device_logs(device_id);
        CREATE INDEX IF NOT EXISTS idx_lan_device_logs_created ON lan_device_logs(created_at DESC);

        CREATE TABLE IF NOT EXISTS lan_discovered_nodes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          node_key TEXT NOT NULL UNIQUE,
          hostname TEXT,
          ip_address TEXT NOT NULL,
          mac_address TEXT,
          os_platform TEXT,
          os_user TEXT,
          client_version TEXT,
          has_client_app INTEGER NOT NULL DEFAULT 0,
          client_port INTEGER,
          is_registered INTEGER NOT NULL DEFAULT 0,
          registered_device_id TEXT,
          status TEXT NOT NULL DEFAULT 'reachable',
          discovery_source TEXT NOT NULL DEFAULT 'lan_scan',
          last_seen_at TEXT DEFAULT (datetime('now', 'localtime')),
          created_at TEXT DEFAULT (datetime('now', 'localtime'))
        );
      `);
    } catch (err) {
      console.warn("[LAN Schema] Initialization warning:", err);
    }
  }

  try {
    const existing = masterDb.prepare("SELECT * FROM lan_server_config WHERE id = 1").get() as LanServerConfigRow | undefined;
    if (!existing) {
      const serverUuid = `OMNI-SRV-${crypto.randomUUID().toUpperCase().slice(0, 12)}`;
      const hostname = os.hostname() || "Main-Server";
      const port = Number(process.env.ELECTRON_WORKER_PORT || process.env.PORT || 3000) || 3000;
      masterDb.prepare(`
        INSERT INTO lan_server_config (
          id, server_name, host_name, server_uuid, listen_port, advertised_ip,
          require_device_approval, auto_discover_enabled, maintenance_mode,
          heartbeat_interval_sec, max_client_devices, allow_http_lan, use_https_lan,
          system_version, started_at, updated_at
        ) VALUES (1, ?, ?, ?, ?, '', 1, 1, 0, 15, 50, 1, 0, '2.0.0-LAN', datetime('now', 'localtime'), datetime('now', 'localtime'))
      `).run(`OmniFly Pro Main Server (${hostname})`, hostname, serverUuid, port);
    }
  } catch (err) {
    console.warn("[LAN Schema] Seed server config warning:", err);
  }
}

export function getLanServerConfig(): LanServerConfigRow {
  ensureLanTablesInitialized();
  const row = masterDb.prepare("SELECT * FROM lan_server_config WHERE id = 1").get() as LanServerConfigRow | undefined;
  if (row) return row;
  return {
    id: 1,
    server_name: "OmniFly Pro Main Server",
    host_name: os.hostname() || "Main-Server",
    server_uuid: "OMNI-SRV-MAIN",
    listen_port: 3000,
    advertised_ip: "",
    require_device_approval: 1,
    auto_discover_enabled: 1,
    maintenance_mode: 0,
    heartbeat_interval_sec: 15,
    max_client_devices: 50,
    allow_http_lan: 1,
    use_https_lan: 0,
    system_version: "2.0.0-LAN",
    started_at: serverProcessStartTimeIso,
    updated_at: serverProcessStartTimeIso,
  };
}

export function recordLanDeviceLog(params: {
  deviceId?: string | null;
  deviceName?: string | null;
  eventType: string;
  severity?: "info" | "warning" | "error" | "security";
  message: string;
  userId?: number | null;
  username?: string | null;
  ipAddress?: string | null;
  metadata?: Record<string, any>;
}): void {
  try {
    ensureLanTablesInitialized();
    const cleanMeta = params.metadata ? { ...params.metadata } : undefined;
    if (cleanMeta) {
      delete cleanMeta.password;
      delete cleanMeta.token;
      delete cleanMeta.deviceSecret;
      delete cleanMeta.pairingToken;
    }
    masterDb.prepare(`
      INSERT INTO lan_device_logs (
        device_id, device_name, event_type, severity, message,
        user_id, username, ip_address, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    `).run(
      params.deviceId || null,
      params.deviceName || null,
      params.eventType,
      params.severity || "info",
      params.message,
      params.userId || null,
      params.username || null,
      params.ipAddress || null,
      cleanMeta ? JSON.stringify(cleanMeta) : null
    );
  } catch {}
}
