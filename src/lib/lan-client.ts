export type LanConnectionState =
  | "connected"
  | "connecting"
  | "server_offline"
  | "network_unavailable"
  | "authentication_required"
  | "device_not_approved"
  | "device_revoked"
  | "connection_lost"
  | "server_maintenance";

export interface LanClientConfig {
  mode: "auto" | "client";
  serverUrl: string;
  serverName?: string;
  serverUuid?: string;
  deviceId?: string;
  deviceSecret?: string;
  deviceName?: string;
  autoReconnect: boolean;
  lastKnownStatus?: string;
  pairedAt?: string;
  lastConnectedAt?: string;
}

const STORAGE_KEY = "omnifly_lan_client_config";
const FINGERPRINT_KEY = "omnifly_lan_client_fingerprint";
const LAST_CONNECTED_KEY = "omnifly_lan_last_connected_at";

export function getLastConnectedAt(): string {
  if (typeof window === "undefined") return "";
  try {
    return localStorage.getItem(LAST_CONNECTED_KEY) || getStoredLanClientConfig()?.lastConnectedAt || "";
  } catch {
    return "";
  }
}

let lastTouchMs = 0;
export function markLastConnectedAt(force = false): string {
  const nowIso = new Date().toISOString();
  if (typeof window === "undefined") return nowIso;
  const nowMs = Date.now();
  if (!force && nowMs - lastTouchMs < 15000) return getLastConnectedAt() || nowIso;
  lastTouchMs = nowMs;
  try {
    localStorage.setItem(LAST_CONNECTED_KEY, nowIso);
    const cfg = getStoredLanClientConfig();
    if (cfg) {
      cfg.lastConnectedAt = nowIso;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    }
  } catch {}
  return nowIso;
}

export function getStoredLanClientConfig(): LanClientConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        mode: parsed.mode === "client" ? "client" : "auto",
        serverUrl: String(parsed.serverUrl || "").replace(/\/+$/, ""),
        serverName: parsed.serverName || "",
        serverUuid: parsed.serverUuid || "",
        deviceId: parsed.deviceId || "",
        deviceSecret: parsed.deviceSecret || "",
        deviceName: parsed.deviceName || "",
        autoReconnect: parsed.autoReconnect !== false,
        lastKnownStatus: parsed.lastKnownStatus || "",
        pairedAt: parsed.pairedAt || "",
        lastConnectedAt: parsed.lastConnectedAt || "",
      };
    }
  } catch {}
  return null;
}

export function saveLanClientConfig(cfg: LanClientConfig): void {
  if (typeof window === "undefined") return;
  try {
    const clean: LanClientConfig = {
      ...cfg,
      serverUrl: String(cfg.serverUrl || "").replace(/\/+$/, ""),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    if (clean.lastConnectedAt) {
      localStorage.setItem(LAST_CONNECTED_KEY, clean.lastConnectedAt);
    }
    if ((window as any).electronAPI?.saveLanClientConfig) {
      void (window as any).electronAPI.saveLanClientConfig(clean).catch(() => {});
    }
    window.dispatchEvent(new CustomEvent("omnifly:lan-config-updated", { detail: clean }));
  } catch {}
}

export function clearLanClientConfig(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
    if ((window as any).electronAPI?.saveLanClientConfig) {
      void (window as any).electronAPI.saveLanClientConfig(null).catch(() => {});
    }
    window.dispatchEvent(new CustomEvent("omnifly:lan-config-updated", { detail: null }));
  } catch {}
}

export function getOrCreateClientFingerprint(): string {
  if (typeof window === "undefined") return "WEB-CLIENT-SSR";
  try {
    const existing = localStorage.getItem(FINGERPRINT_KEY);
    if (existing && existing.length >= 8) return existing;
    const ua = navigator.userAgent || "Desktop";
    const plat = navigator.platform || "OS";
    const rand =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().toUpperCase().slice(0, 12)
        : Math.random().toString(36).slice(2, 14).toUpperCase();
    const fp = `FP-${plat.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase() || "PC"}-${rand}-${Math.abs(
      Array.from(ua).reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) | 0, 7)
    )
      .toString(36)
      .toUpperCase()
      .slice(0, 4)}`;
    localStorage.setItem(FINGERPRINT_KEY, fp);
    return fp;
  } catch {
    return `FP-CLIENT-${Date.now().toString(36).toUpperCase()}`;
  }
}

export function resolveApiBaseUrl(): string {
  if (typeof window === "undefined") return "";
  const cfg = getStoredLanClientConfig();
  if (cfg?.mode === "client" && cfg.serverUrl) {
    try {
      const targetOrigin = new URL(cfg.serverUrl).origin;
      if (targetOrigin !== window.location.origin) {
        return cfg.serverUrl;
      }
    } catch {}
  }
  return "";
}

export function buildLanApiUrl(path: string): string {
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  const base = resolveApiBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

export function isRunningAsLanClient(): boolean {
  if (typeof window === "undefined") return false;
  const cfg = getStoredLanClientConfig();
  if (cfg?.mode === "client" && cfg.deviceId) return true;
  if (typeof window.location?.pathname === "string" && window.location.pathname.startsWith("/client")) {
    return true;
  }
  return false;
}

const nativeFetch: typeof fetch | null =
  typeof window !== "undefined" && typeof window.fetch === "function"
    ? window.fetch.bind(window)
    : typeof globalThis !== "undefined" && typeof globalThis.fetch === "function"
    ? globalThis.fetch.bind(globalThis)
    : null;

export async function lanFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const execFetch = nativeFetch || fetch;
  if (typeof window === "undefined") {
    return execFetch(input, init);
  }

  let urlStr = "";
  if (typeof input === "string") {
    urlStr = input;
  } else if (input instanceof URL) {
    urlStr = input.toString();
  } else if (input instanceof Request) {
    urlStr = input.url;
  }

  const cfg = getStoredLanClientConfig();
  const isRelativeApi = urlStr.startsWith("/api/") || urlStr === "/api";
  const isAbsoluteSameOrLanApi =
    urlStr.includes("/api/") &&
    (urlStr.startsWith(window.location.origin) ||
      Boolean(cfg?.serverUrl && urlStr.startsWith(cfg.serverUrl)));

  if (!isRelativeApi && !isAbsoluteSameOrLanApi) {
    return execFetch(input, init);
  }

  let finalUrl = urlStr;
  if (isRelativeApi) {
    const base = resolveApiBaseUrl();
    if (base) {
      finalUrl = `${base}${urlStr}`;
    }
  }

  const method = (init?.method || (input instanceof Request ? input.method : "GET") || "GET").toUpperCase();
  const headers = new Headers(
    init?.headers || (input instanceof Request ? input.headers : undefined)
  );

  if (cfg?.deviceId) {
    if (!headers.has("x-lan-device-id")) headers.set("x-lan-device-id", cfg.deviceId);
    if (cfg.deviceSecret && !headers.has("x-lan-device-secret")) {
      headers.set("x-lan-device-secret", cfg.deviceSecret);
    }
    if (cfg.deviceName && !headers.has("x-lan-device-name")) {
      headers.set("x-lan-device-name", encodeURIComponent(cfg.deviceName));
    }
  }

  // Automatic Idempotency Key on financial & operational mutations
  const isMutation = method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
  const skipIdem =
    finalUrl.includes("/api/lan/devices/heartbeat") ||
    finalUrl.includes("/api/auth/login") ||
    finalUrl.includes("/api/auth/logout");

  if (isMutation && !skipIdem && !headers.has("X-Idempotency-Key") && !headers.has("x-idempotency-key")) {
    const idemKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    headers.set("X-Idempotency-Key", idemKey);
  }

  const nextInit: RequestInit = {
    ...init,
    headers,
  };

  try {
    const resp = await execFetch(
      typeof input === "string" || input instanceof URL ? finalUrl : new Request(finalUrl, nextInit),
      typeof input === "string" || input instanceof URL ? nextInit : undefined
    );

    if (resp.ok) {
      markLastConnectedAt(false);
    }

    // Inspect critical LAN session/device termination signals without blocking caller
    if ((resp.status === 401 || resp.status === 403) && !finalUrl.includes("/api/auth/login")) {
      try {
        const clone = resp.clone();
        const data = await clone.json().catch(() => null);
        const code = data?.code;
        if (
          code === "session_revoked" ||
          code === "device_disabled" ||
          code === "device_revoked" ||
          code === "device_not_approved"
        ) {
          window.dispatchEvent(
            new CustomEvent("omnifly:lan-security-state", {
              detail: { state: code, message: data?.error || data?.message },
            })
          );
        }
      } catch {}
    }

    return resp;
  } catch (err) {
    window.dispatchEvent(
      new CustomEvent("omnifly:lan-network-error", {
        detail: { url: finalUrl, method, error: (err as any)?.message || "network_error" },
      })
    );
    throw err;
  }
}

let interceptorInstalled = false;

export function installLanFetchInterceptor(): void {
  if (typeof window === "undefined" || interceptorInstalled) return;
  interceptorInstalled = true;

  try {
    const desc = Object.getOwnPropertyDescriptor(window, "fetch");
    if (!desc || desc.writable || desc.configurable) {
      Object.defineProperty(window, "fetch", {
        value: lanFetch,
        writable: true,
        configurable: true,
      });
    }
  } catch {
    try {
      (window as any).fetch = lanFetch;
    } catch {}
  }
}

