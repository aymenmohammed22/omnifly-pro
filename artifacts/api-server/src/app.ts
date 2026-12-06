import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import path from "node:path";
import fs from "node:fs";
import router from "./routes";
import { logger } from "./lib/logger";
import { getSessionInfo, isLocalDesktopMode } from "./lib/sqlite";
import { triggerDebouncedSync } from "./lib/sync-engine";
import { getUploadsRootPath } from "./lib/db-paths";
import { getPostgresPersistenceStatus } from "./lib/pg-persistence";
import { lanIdempotencyAndSyncMiddleware } from "./lib/lan-network";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    autoLogging: {
      ignore: (req: any) => !(req.originalUrl || req.url || "").startsWith("/api"),
    },
    serializers: {
      req(req: any) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res: any) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
app.use(
  express.json({
    limit: "50mb",
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Serve generated PDFs and uploaded assets with tenant-aware access control
const UPLOADS_ROOT = getUploadsRootPath();
if (fs.existsSync(UPLOADS_ROOT) || (() => { try { fs.mkdirSync(UPLOADS_ROOT, { recursive: true }); return true; } catch { return false; } })()) {
  app.use("/uploads", (req, res, next) => {
    const reqPath = decodeURIComponent(req.path || "/").replace(/\\/g, "/");
    if (reqPath.includes("\0") || reqPath.split("/").some((seg) => seg === "..")) {
      res.status(400).json({ error: "مسار الملف غير صالح" });
      return;
    }

    const lowerPath = reqPath.toLowerCase();
    const isPrivateTenantPath = lowerPath.startsWith("/tenants/");
    const isPrivateCustomerId = /\/website\/tenant_\d+\/customer_ids(\/|$)/i.test(lowerPath);
    const isSensitiveFolder =
      isPrivateTenantPath ||
      isPrivateCustomerId ||
      lowerPath.startsWith("/backups/") ||
      lowerPath.startsWith("/documents/") ||
      lowerPath.startsWith("/passports/") ||
      lowerPath.startsWith("/travel_documents/") ||
      lowerPath.startsWith("/sync-backups/");

    if (isSensitiveFolder) {
      const authHeader = req.headers?.authorization;
      const queryToken = typeof req.query?.token === "string" ? req.query.token.trim() : "";
      const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : queryToken;
      const session = bearerToken ? getSessionInfo(bearerToken) : undefined;
      if (!session) {
        res.status(401).json({ error: "غير مصرح بالوصول إلى هذا الملف" });
        return;
      }

      const tenantMatch = lowerPath.match(/^\/tenants\/(\d+)(\/|$)/) || lowerPath.match(/^\/website\/tenant_(\d+)\/customer_ids(\/|$)/);
      const isDev = session.username?.toLowerCase() === "developer";
      if (tenantMatch && !isDev) {
        const pathTenantId = Number(tenantMatch[1]);
        if (pathTenantId > 0 && pathTenantId !== Number(session.tenantId || 1)) {
          res.status(403).json({ error: "غير مصرح بالوصول إلى ملفات مؤسسة أخرى" });
          return;
        }
      }
    }
    next();
  });

  app.use(
    "/uploads",
    express.static(UPLOADS_ROOT, {
      setHeaders: (res, filePath) => {
        if (filePath.toLowerCase().endsWith(".pdf")) {
          res.setHeader("Content-Type", "application/pdf");
          res.setHeader("Content-Disposition", "inline");
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    }),
  );
}

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    database: {
      internal: "sqlite-wal",
      externalPostgres: getPostgresPersistenceStatus(),
    },
  });
});

app.use((req, res, next) => {
  if (
    isLocalDesktopMode() &&
    (req.method === "POST" || req.method === "PUT" || req.method === "PATCH" || req.method === "DELETE")
  ) {
    const reqUrl = req.originalUrl || req.url || "";
    const skip =
      reqUrl.startsWith("/api/auth/login") ||
      reqUrl.startsWith("/api/sync/") ||
      reqUrl.startsWith("/api/cloud/") ||
      reqUrl.startsWith("/api/health");
    if (!skip) {
      res.on("finish", () => {
        if (res.statusCode < 400) {
          triggerDebouncedSync(400);
        }
      });
    }
  }
  next();
});

app.use("/api", lanIdempotencyAndSyncMiddleware);
app.use("/api", router);

// Error fallback for unmatched /api routes to prevent HTML response
app.use("/api", (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl || req.url}` });
});

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logger.error(err);
  if (req.path.startsWith("/api")) {
    res.status(err.status || 500).json({ error: err.message || "Internal Server Error" });
  } else {
    next(err);
  }
});

// Standalone production static file serving if FRONTEND_DIST is explicitly provided
if (process.env.FRONTEND_DIST) {
  const distPath = path.resolve(process.env.FRONTEND_DIST);
  if (fs.existsSync(path.join(distPath, "index.html"))) {
    app.use(express.static(distPath));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api")) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      res.sendFile(path.join(distPath, "index.html"), (err) => {
        if (err) next(err);
      });
    });
  }
}

export default app;
