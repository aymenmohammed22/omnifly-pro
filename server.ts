import express from "express";
import fs from "fs";
import path from "path";
import http from "http";
import https from "https";
import { createRequire } from "node:module";
import type { Server } from "http";
import apiApp from "./artifacts/api-server/src/app.js";

const localRequire =
  typeof require !== "undefined"
    ? require
    : createRequire(path.join(process.cwd(), "package.json"));

function getCliArgValue(flag: string): string | undefined {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === flag && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}

function resolveDistDir(): string {
  if (process.env.APP_ROOT && fs.existsSync(path.join(process.env.APP_ROOT, "dist", "index.html"))) {
    return path.join(process.env.APP_ROOT, "dist");
  }
  if (process.env.APP_ROOT && fs.existsSync(path.join(process.env.APP_ROOT, "index.html"))) {
    return process.env.APP_ROOT;
  }
  const cwdDist = path.resolve(process.cwd(), "dist");
  if (fs.existsSync(path.join(cwdDist, "index.html"))) {
    return cwdDist;
  }
  if (typeof __dirname !== "undefined") {
    if (fs.existsSync(path.join(__dirname, "index.html"))) {
      return __dirname;
    }
    const siblingDist = path.resolve(__dirname, "dist");
    if (fs.existsSync(path.join(siblingDist, "index.html"))) {
      return siblingDist;
    }
    const parentDist = path.resolve(__dirname, "..", "dist");
    if (fs.existsSync(path.join(parentDist, "index.html"))) {
      return parentDist;
    }
  }
  return cwdDist;
}

let activeServer: Server | null = null;
let activeTlsServer: https.Server | null = null;
let activeServerInfo: { app: express.Express; server: Server; port: number } | null = null;

export async function shutdownServerSafely(): Promise<void> {
  if (activeTlsServer) {
    await new Promise<void>((resolve) => {
      activeTlsServer!.close(() => resolve());
    });
    activeTlsServer = null;
  }
  if (activeServer) {
    await new Promise<void>((resolve) => {
      activeServer!.close(() => resolve());
    });
    activeServer = null;
    activeServerInfo = null;
  }
  try {
    const { stopLanNetworkServices } = await import("./artifacts/api-server/src/lib/lan-network.js");
    stopLanNetworkServices();
  } catch {}
  try {
    const { closeDatabaseSafely } = await import("./artifacts/api-server/src/lib/sqlite.js");
    closeDatabaseSafely();
  } catch {}
}

export async function startServer(portOverride?: number): Promise<{ app: express.Express; server: Server; port: number }> {
  if (activeServerInfo) {
    return activeServerInfo;
  }

  if (process.env.APP_ROOT && fs.existsSync(process.env.APP_ROOT)) {
    try {
      process.chdir(process.env.APP_ROOT);
    } catch {}
  }

  const app = express();
  const cliPort = getCliArgValue("--port");
  const cliHost = getCliArgValue("--host");
  const PORT = Number(portOverride ?? cliPort ?? process.env.ELECTRON_WORKER_PORT ?? (process.env.PORT === "8080" ? 3000 : process.env.PORT)) || 3000;
  const HOST = cliHost || process.env.HOST || "0.0.0.0";

  // Enable gzip compression across API responses, Vite dev transforms, and static assets (safe fallback if omitted)
  try {
    const compressionMod = localRequire("compression");
    const compression = compressionMod?.default || compressionMod;
    if (typeof compression === "function") {
      app.use(compression({ threshold: 1024 }));
    }
  } catch (compErr: any) {
    console.warn("[Server] Optional compression middleware skipped:", compErr?.message || compErr);
  }

  // Mount API app routes
  app.use(apiApp);

  const httpServer = http.createServer(app);
  const isCompiledBundle = typeof __filename !== "undefined" && __filename.endsWith(".cjs");
  const isProduction = process.env.NODE_ENV === "production" || (isCompiledBundle && process.env.NODE_ENV !== "development");

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === "true" ? false : { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = resolveDistDir();
    app.use(
      "/assets",
      express.static(path.join(distDir, "assets"), {
        maxAge: "1y",
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
      })
    );
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api") || req.path.startsWith("/uploads")) {
        return next();
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  // Optional TLS/HTTPS LAN listener when certificate files are configured
  const tlsKeyPath = process.env.OMNIFLY_HTTPS_KEY;
  const tlsCertPath = process.env.OMNIFLY_HTTPS_CERT;
  const tlsPort = Number(process.env.OMNIFLY_HTTPS_PORT || 3443);
  if (tlsKeyPath && tlsCertPath && fs.existsSync(tlsKeyPath) && fs.existsSync(tlsCertPath)) {
    try {
      const tlsServer = https.createServer(
        {
          key: fs.readFileSync(tlsKeyPath),
          cert: fs.readFileSync(tlsCertPath),
        },
        app
      );
      tlsServer.on("error", (tlsErr) => {
        console.warn("[LAN TLS] Optional HTTPS listener notice:", tlsErr.message);
      });
      tlsServer.listen(tlsPort, HOST, () => {
        activeTlsServer = tlsServer;
        console.log(`[LAN TLS] HTTPS server running on https://${HOST}:${tlsPort}`);
      });
    } catch (e: any) {
      console.warn("[LAN TLS] Could not start optional HTTPS server:", e?.message || e);
    }
  }

  return new Promise((resolve, reject) => {
    httpServer.on("error", (err) => {
      reject(err);
    });
    httpServer.listen(PORT, HOST, () => {
      activeServer = httpServer;
      activeServerInfo = { app, server: httpServer, port: PORT };
      console.log(`Server running on http://${HOST}:${PORT}`);
      resolve(activeServerInfo);
    });
  });
}

// Auto-start in all standalone/forked modes (tsx, node dist/server.cjs, Electron utilityProcess.fork, ELECTRON_RUN_AS_NODE)
// Skip auto-start ONLY when Electron main process explicitly sets OMNIFLY_IN_PROCESS_SERVER=1 before require()
if (process.env.OMNIFLY_IN_PROCESS_SERVER !== "1") {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}
