import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();
const ELECTRON_VERSION = "33.4.11";
const ELECTRON_ABI = "130"; // Electron 33.x uses NODE_MODULE_VERSION 130
const APP_NAME = "OmniFly_Pro";
const OUT_DIR = path.join(ROOT, "dist-desktop");
const TARGET_DIR = path.join(OUT_DIR, `${APP_NAME}-win32-x64`);
const TOOLS_DIR = path.join(os.tmpdir(), "omnifly-electron-tools");
const RUNTIME_TOOLS_DIR = path.join(TOOLS_DIR, "runtime-deps");

function isValidPackageDir(pkgDir, requiredFiles = ["package.json"]) {
  try {
    if (!fs.existsSync(pkgDir)) return false;
    for (const rel of requiredFiles) {
      if (!fs.existsSync(path.join(pkgDir, rel))) return false;
    }
    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
    return Boolean(pkgJson && typeof pkgJson.name === "string" && pkgJson.name.length > 0);
  } catch {
    return false;
  }
}

function installToIsolatedToolsDir(pkgSpecs, targetDir = TOOLS_DIR) {
  const specs = Array.isArray(pkgSpecs) ? pkgSpecs.join(" ") : String(pkgSpecs);
  fs.mkdirSync(targetDir, { recursive: true });
  const pkgJsonPath = path.join(targetDir, "package.json");
  if (!fs.existsSync(pkgJsonPath)) {
    fs.writeFileSync(
      pkgJsonPath,
      JSON.stringify({ name: path.basename(targetDir), private: true }, null, 2),
      "utf8"
    );
  }
  execSync(
    `npm install --prefix "${targetDir}" --no-save --no-package-lock --legacy-peer-deps --ignore-scripts --no-audit --no-fund ${specs}`,
    { cwd: targetDir, stdio: "inherit" }
  );
}

async function importPackagerFromBase(baseDir, entryFile) {
  try {
    const req = createRequire(path.join(baseDir, "package.json"));
    const mod = req("@electron/packager");
    const fn = mod.packager || mod.default;
    if (typeof fn === "function") return fn;
  } catch {}
  const mod = await import(pathToFileURL(entryFile).href);
  const fn = mod.packager || mod.default;
  if (typeof fn !== "function") {
    throw new Error(`Invalid @electron/packager export from ${entryFile}`);
  }
  return fn;
}

async function loadPackager({ forceIsolated = false, cleanIsolated = false } = {}) {
  const packagerRequiredFiles = ["package.json", "dist/index.js", "dist/packager.js", "dist/common.js"];

  if (!forceIsolated) {
    const localPackagerDir = path.join(ROOT, "node_modules", "@electron", "packager");
    const localPackagerEntry = path.join(localPackagerDir, "dist", "index.js");
    if (isValidPackageDir(localPackagerDir, packagerRequiredFiles)) {
      try {
        return await importPackagerFromBase(ROOT, localPackagerEntry);
      } catch (err) {
        console.warn(`[Electron Packager] Local @electron/packager unusable (${err.message}); using isolated build cache.`);
      }
    } else if (fs.existsSync(localPackagerDir)) {
      console.warn("[Electron Packager] Local node_modules/@electron/packager is incomplete; bypassing it and using isolated build cache.");
    }
  }

  const isolatedPackagerDir = path.join(TOOLS_DIR, "node_modules", "@electron", "packager");
  const isolatedPackagerEntry = path.join(isolatedPackagerDir, "dist", "index.js");

  if (cleanIsolated && fs.existsSync(isolatedPackagerDir)) {
    fs.rmSync(isolatedPackagerDir, { recursive: true, force: true });
  }

  if (!isValidPackageDir(isolatedPackagerDir, packagerRequiredFiles)) {
    if (fs.existsSync(isolatedPackagerDir)) {
      fs.rmSync(isolatedPackagerDir, { recursive: true, force: true });
    }
    console.log("[Electron Packager] Installing @electron/packager into isolated build cache...");
    installToIsolatedToolsDir("@electron/packager@^18.4.4", TOOLS_DIR);
  }

  return await importPackagerFromBase(TOOLS_DIR, isolatedPackagerEntry);
}

function copyNodeModulesPackages(srcNodeModules, destNodeModules) {
  if (!fs.existsSync(srcNodeModules)) return;
  fs.mkdirSync(destNodeModules, { recursive: true });

  for (const entry of fs.readdirSync(srcNodeModules, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || !entry.isDirectory()) continue;

    if (entry.name.startsWith("@")) {
      const srcScopeDir = path.join(srcNodeModules, entry.name);
      const destScopeDir = path.join(destNodeModules, entry.name);
      fs.mkdirSync(destScopeDir, { recursive: true });
      for (const sub of fs.readdirSync(srcScopeDir, { withFileTypes: true })) {
        if (sub.name.startsWith(".") || !sub.isDirectory()) continue;
        const srcPkg = path.join(srcScopeDir, sub.name);
        const destPkg = path.join(destScopeDir, sub.name);
        if (!isValidPackageDir(destPkg)) {
          fs.cpSync(srcPkg, destPkg, { recursive: true, force: true, dereference: true });
        }
      }
      continue;
    }

    const srcPkg = path.join(srcNodeModules, entry.name);
    const destPkg = path.join(destNodeModules, entry.name);
    if (!isValidPackageDir(destPkg)) {
      fs.cpSync(srcPkg, destPkg, { recursive: true, force: true, dereference: true });
    }
  }
}

function ensureRuntimePackages(appPkgRoot, requiredRuntimePkgs) {
  const destNodeModules = path.join(appPkgRoot, "node_modules");
  const missingInApp = requiredRuntimePkgs.filter(
    (pkg) => !isValidPackageDir(path.join(destNodeModules, pkg))
  );
  if (missingInApp.length === 0) return;

  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const depsMap = { ...(rootPkg.dependencies || {}), ...(rootPkg.devDependencies || {}) };
  const runtimeNodeModules = path.join(RUNTIME_TOOLS_DIR, "node_modules");

  const missingInCache = missingInApp.filter(
    (pkg) => !isValidPackageDir(path.join(runtimeNodeModules, pkg))
  );
  if (missingInCache.length > 0) {
    const specs = missingInCache.map((pkg) => {
      const ver = depsMap[pkg];
      return ver ? `${pkg}@${ver}` : pkg;
    });
    console.log(`[Electron Packager] Fetching missing runtime packages (${missingInCache.join(", ")}) into isolated cache...`);
    installToIsolatedToolsDir(specs, RUNTIME_TOOLS_DIR);
  }

  copyNodeModulesPackages(runtimeNodeModules, destNodeModules);
}

function extractSingleFileFromTarGz(gzBuffer, targetSuffix) {
  const tar = zlib.gunzipSync(gzBuffer);
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;

    const nameRaw = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefixRaw = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const fullName = (prefixRaw ? `${prefixRaw}/${nameRaw}` : nameRaw).replace(/\\/g, "/");
    const sizeOctal = header.subarray(124, 136).toString("utf8").replace(/\0.*$/, "").trim();
    const size = parseInt(sizeOctal || "0", 8) || 0;
    const typeFlag = String.fromCharCode(header[156] || 48);

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    const paddedBlocks = Math.ceil(size / 512) * 512;

    if ((typeFlag === "0" || typeFlag === "\0") && fullName.endsWith(targetSuffix)) {
      return tar.subarray(dataStart, dataEnd);
    }

    offset = dataStart + paddedBlocks;
  }
  return null;
}

function ensureBetterSqlite3JsPackage(appPkgRoot) {
  const pkgJsonDest = path.join(appPkgRoot, "node_modules", "better-sqlite3", "package.json");
  if (fs.existsSync(pkgJsonDest)) {
    return;
  }

  let sourceNodeModules = path.join(ROOT, "node_modules");
  if (!fs.existsSync(path.join(sourceNodeModules, "better-sqlite3", "package.json"))) {
    const toolsBsPkg = path.join(TOOLS_DIR, "node_modules", "better-sqlite3", "package.json");
    if (!fs.existsSync(toolsBsPkg)) {
      console.log("[Electron SQLite] Fetching better-sqlite3 JS wrapper into isolated build cache...");
      installToIsolatedToolsDir("better-sqlite3@^11.10.0");
    }
    sourceNodeModules = path.join(TOOLS_DIR, "node_modules");
  }

  for (const dep of ["better-sqlite3", "bindings", "file-uri-to-path"]) {
    const src = path.join(sourceNodeModules, dep);
    const dest = path.join(appPkgRoot, "node_modules", dep);
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.cpSync(src, dest, { recursive: true, force: true });
    }
  }
}

async function ensureWindowsBetterSqlite3(appPkgRoot) {
  ensureBetterSqlite3JsPackage(appPkgRoot);

  const targetNodePath = path.join(
    appPkgRoot,
    "node_modules",
    "better-sqlite3",
    "build",
    "Release",
    "better_sqlite3.node"
  );
  fs.mkdirSync(path.dirname(targetNodePath), { recursive: true });

  const localPrebuild = path.join(ROOT, "artifacts", "desktop-binaries", `better_sqlite3-win32-x64-v${ELECTRON_ABI}.node`);
  if (fs.existsSync(localPrebuild)) {
    const localBuf = fs.readFileSync(localPrebuild);
    if (localBuf.length > 10000 && localBuf.subarray(0, 2).toString("ascii") === "MZ") {
      fs.writeFileSync(targetNodePath, localBuf);
      console.log(`[Electron SQLite] Embedded local prebuilt win32-x64 better_sqlite3.node (${(localBuf.length / 1024).toFixed(0)} KB)`);
      return;
    }
  }

  const pkgPath = path.join(appPkgRoot, "node_modules", "better-sqlite3", "package.json");
  const version = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, "utf8")).version : "11.10.0";
  const prebuildUrl = `https://github.com/WiseLibs/better-sqlite3/releases/download/v${version}/better-sqlite3-v${version}-electron-v${ELECTRON_ABI}-win32-x64.tar.gz`;
  console.log(`[Electron SQLite] Fetching win32-x64 Electron v${ELECTRON_VERSION} (ABI ${ELECTRON_ABI}) prebuild for better-sqlite3 v${version}...`);

  try {
    const res = await fetch(prebuildUrl, { redirect: "follow" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const gzBuffer = Buffer.from(await res.arrayBuffer());
    const nodeBinary = extractSingleFileFromTarGz(gzBuffer, "build/Release/better_sqlite3.node");
    if (!nodeBinary || nodeBinary.length < 10000 || nodeBinary.subarray(0, 2).toString("ascii") !== "MZ") {
      throw new Error("Extracted better_sqlite3.node is missing or not a valid Windows PE binary.");
    }
    fs.writeFileSync(targetNodePath, nodeBinary);
    console.log(`[Electron SQLite] Embedded downloaded win32-x64 better_sqlite3.node (${(nodeBinary.length / 1024).toFixed(0)} KB)`);
    return;
  } catch (err) {
    console.warn(`[Electron SQLite] Prebuild download notice: ${err.message}`);
    if (process.platform === "win32") {
      console.log(`[Electron SQLite] Compiling locally on Windows using @electron/rebuild -v ${ELECTRON_VERSION}...`);
      execSync(`npx --yes @electron/rebuild@^4.2.0 -v ${ELECTRON_VERSION} -f -w better-sqlite3`, {
        cwd: ROOT,
        stdio: "inherit",
      });
      const localBuilt = path.join(ROOT, "node_modules", "better-sqlite3", "build", "Release", "better_sqlite3.node");
      if (fs.existsSync(localBuilt)) {
        fs.copyFileSync(localBuilt, targetNodePath);
        return;
      }
    }
    throw new Error(`Could not obtain Windows better_sqlite3.node for Electron ${ELECTRON_VERSION}: ${err.message}`);
  }
}

async function ensureCleanSeedDatabase(appPkgRoot) {
  const srcDb = path.join(ROOT, "artifacts", "api-server", "data", "pos.db");
  const destDataDir = path.join(appPkgRoot, "artifacts", "api-server", "data");
  const destDb = path.join(destDataDir, "pos.db");

  fs.mkdirSync(destDataDir, { recursive: true });

  for (const entry of fs.readdirSync(destDataDir)) {
    if (
      entry.endsWith("-wal") ||
      entry.endsWith("-shm") ||
      entry.endsWith("-journal") ||
      entry.includes(".corrupt.") ||
      entry === "sync-backups" ||
      entry === ".omni-install.json" ||
      entry === ".pg-sync-state.json"
    ) {
      fs.rmSync(path.join(destDataDir, entry), { recursive: true, force: true });
    }
  }

  if (!fs.existsSync(srcDb)) {
    return;
  }

  try {
    const req = createRequire(import.meta.url);
    const { DatabaseSync } = req("node:sqlite");
    const db = new DatabaseSync(srcDb);
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      if (fs.existsSync(destDb)) fs.unlinkSync(destDb);
      const escapedDest = destDb.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escapedDest}';`);
      console.log(`[Electron SQLite] Created clean standalone seed database at ${destDb}`);
      return;
    } finally {
      db.close();
    }
  } catch (nodeSqliteErr) {
    console.warn(`[Electron SQLite] node:sqlite checkpoint skipped (${nodeSqliteErr.message}); copying pos.db directly.`);
    fs.copyFileSync(srcDb, destDb);
    console.log(`[Electron SQLite] Copied seed database to ${destDb}`);
  }
}

function isValidZipFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 50 * 1024 * 1024) return false;
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(2);
      fs.readSync(fd, buf, 0, 2, 0);
      return buf[0] === 0x50 && buf[1] === 0x4b; // "PK"
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function findCachedElectronZipDir(zipName) {
  const desktopBinDir = path.join(ROOT, "artifacts", "desktop-binaries");
  const toolsCacheDir = path.join(TOOLS_DIR, "electron-cache");
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const directCandidates = [
    desktopBinDir,
    toolsCacheDir,
    path.join(localAppData, "electron", "Cache"),
    path.join(os.homedir(), ".cache", "electron"),
  ];

  for (const dir of directCandidates) {
    if (!dir || !fs.existsSync(dir)) continue;
    const directZip = path.join(dir, zipName);
    if (isValidZipFile(directZip)) {
      return dir;
    }
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          const nestedDir = path.join(dir, entry.name);
          if (isValidZipFile(path.join(nestedDir, zipName))) {
            return nestedDir;
          }
        }
      }
    } catch {}
  }
  return null;
}

async function downloadFileToPath(url, destPath, connectTimeoutMs = 20000) {
  const tmpPath = `${destPath}.downloading`;
  if (fs.existsSync(tmpPath)) {
    try { fs.unlinkSync(tmpPath); } catch {}
  }
  const ctrl = new AbortController();
  const connectTimer = setTimeout(() => ctrl.abort(new Error(`Connect timeout after ${connectTimeoutMs}ms`)), connectTimeoutMs);
  let bodyTimer = null;
  try {
    const res = await fetch(url, { redirect: "follow", signal: ctrl.signal });
    clearTimeout(connectTimer);
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    bodyTimer = setTimeout(() => ctrl.abort(new Error("Download transfer timeout")), 300000);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const fileStream = fs.createWriteStream(tmpPath);
    const reader = res.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.length > 0) {
          if (!fileStream.write(value)) {
            await new Promise((resolve, reject) => {
              fileStream.once("drain", resolve);
              fileStream.once("error", reject);
            });
          }
        }
      }
      await new Promise((resolve, reject) => {
        fileStream.end(() => resolve());
        fileStream.once("error", reject);
      });
    } catch (streamErr) {
      fileStream.destroy();
      throw streamErr;
    }

    if (!isValidZipFile(tmpPath)) {
      throw new Error("Downloaded Electron archive is incomplete or invalid.");
    }
    fs.renameSync(tmpPath, destPath);
  } finally {
    clearTimeout(connectTimer);
    if (bodyTimer) clearTimeout(bodyTimer);
    if (fs.existsSync(tmpPath)) {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  }
}

async function ensureElectronZipDir() {
  const zipName = `electron-v${ELECTRON_VERSION}-win32-x64.zip`;
  const cachedDir = findCachedElectronZipDir(zipName);
  if (cachedDir) {
    console.log(`[Electron Packager] Using cached offline Electron archive from ${path.join(cachedDir, zipName)}`);
    return cachedDir;
  }

  const toolsCacheDir = path.join(TOOLS_DIR, "electron-cache");
  const destZip = path.join(toolsCacheDir, zipName);
  const customMirror = process.env.ELECTRON_MIRROR ? String(process.env.ELECTRON_MIRROR).replace(/\/+$/, "") : "";

  const candidateUrls = [
    ...(customMirror ? [`${customMirror}/v${ELECTRON_VERSION}/${zipName}`, `${customMirror}/${ELECTRON_VERSION}/${zipName}`] : []),
    `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/${zipName}`,
    `https://cdn.npmmirror.com/binaries/electron/v${ELECTRON_VERSION}/${zipName}`,
    `https://npmmirror.com/mirrors/electron/v${ELECTRON_VERSION}/${zipName}`,
  ];

  const errors = [];
  for (const url of candidateUrls) {
    try {
      console.log(`[Electron Packager] Downloading Electron v${ELECTRON_VERSION} from ${url}...`);
      await downloadFileToPath(url, destZip, 20000);
      if (isValidZipFile(destZip)) {
        console.log(`[Electron Packager] Cached Electron archive at ${destZip}`);
        return toolsCacheDir;
      }
    } catch (err) {
      const msg = err?.cause?.code || err?.code || err?.message || String(err);
      errors.push(`${url} -> ${msg}`);
      console.warn(`[Electron Packager] Mirror notice (${msg}), trying next source...`);
    }
  }

  throw new Error(
    `تعذر تنزيل حزمة Electron v${ELECTRON_VERSION} بسبب انقطاع أو بطء الاتصال بالخوادم:\n` +
      errors.join("\n") +
      `\n\nالحل السريع: يمكنك تنزيل الملف ${zipName} من أي متصفح عبر:\n` +
      `https://cdn.npmmirror.com/binaries/electron/v${ELECTRON_VERSION}/${zipName}\n` +
      `ثم وضعه داخل المجلد: ${path.join(ROOT, "artifacts", "desktop-binaries")} وإعادة تشغيل npm run electron:package.`
  );
}

function ensureBuildDependenciesAndBuild() {
  const binDir = path.join(ROOT, "node_modules", ".bin");
  const viteBin = path.join(binDir, process.platform === "win32" ? "vite.cmd" : "vite");
  const esbuildBin = path.join(binDir, process.platform === "win32" ? "esbuild.cmd" : "esbuild");
  const coreCliPkgs = ["vite", "esbuild", "react", "react-dom"];
  const missingCore = coreCliPkgs.filter(
    (pkg) => !isValidPackageDir(path.join(ROOT, "node_modules", pkg))
  );

  if (!fs.existsSync(viteBin) || !fs.existsSync(esbuildBin) || missingCore.length > 0) {
    console.log(
      `[Electron Packager] Fresh workspace or missing core build tools (${
        missingCore.length > 0 ? missingCore.join(", ") : "vite/esbuild CLI"
      }). Installing project dependencies...`
    );
    execSync("node scripts/safe-npm-install.mjs", { cwd: ROOT, stdio: "inherit" });
  } else {
    const targetedBuildPkgs = ["@vitejs/plugin-react", "@tailwindcss/vite", "tailwindcss", "react-is"];
    const missingTargeted = targetedBuildPkgs.filter(
      (pkg) => !isValidPackageDir(path.join(ROOT, "node_modules", pkg))
    );
    if (missingTargeted.length > 0) {
      const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
      const depsMap = { ...(rootPkg.dependencies || {}), ...(rootPkg.devDependencies || {}) };
      const specs = missingTargeted.map((pkg) => (depsMap[pkg] ? `${pkg}@${depsMap[pkg]}` : pkg)).join(" ");
      console.log(`[Electron Packager] Installing missing build packages (${missingTargeted.join(", ")})...`);
      execSync(
        `npm install --no-save --no-package-lock --legacy-peer-deps --ignore-scripts --no-audit --no-fund ${specs}`,
        { cwd: ROOT, stdio: "inherit" }
      );
    }
  }

  if (!process.argv.includes("--skip-build")) {
    console.log("[Electron Packager] Building frontend, backend bundle, and Electron entry...");
    const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
    execSync(`${npxCmd} vite build`, { cwd: ROOT, stdio: "inherit" });
    execSync(`${npxCmd} esbuild server.ts --bundle --platform=node --format=cjs --packages=external --sourcemap --outfile=dist/server.cjs`, { cwd: ROOT, stdio: "inherit" });
    execSync("npm run build:electron", { cwd: ROOT, stdio: "inherit" });
  }
}

async function main() {
  ensureBuildDependenciesAndBuild();

  const iconPath = path.join(ROOT, "public", "omnisystem-logo.ico");

  if (!fs.existsSync(path.join(ROOT, "dist", "server.cjs")) || !fs.existsSync(path.join(ROOT, "dist", "index.html"))) {
    throw new Error("Build artifacts missing in dist/. Run `npm run build` first.");
  }

  const requiredRuntimePkgs = ["compression", "express", "cors", "multer", "pdf-lib", "pg", "pino", "pino-http", "qrcode"];

  const ignorePatterns = [
    "^/\\.git($|/)",
    "^/\\.aistudio($|/)",
    "^/dist-desktop($|/)",
    "^/scripts($|/)",
    "^/node_modules/@electron($|/)",
    "^/node_modules/electron($|/)",
    "^/artifacts/desktop-binaries($|/)",
    "^/artifacts/pos-system($|/)",
    "^/artifacts/api-server/src($|/)",
    "^/artifacts/api-server/\\.tsbuildinfo$",
    "^/artifacts/mockup-sandbox($|/)",
    "^/WhatsApp-Source-And-Run($|/)",
    "^/app($|/)",
    "^/public/assets/aistudio/.*\\.(json|mjs)$",
    "^/dist/assets/aistudio/.*\\.(json|mjs)$",
    "^/\\.npmignore$",
    "^/\\.gitignore$",
    "^/.*\\.mjs$",
    "^/.*\\.bat$",
    "^/.*\\.md$",
    "^/artifacts/api-server/data/.*(-wal|-shm|-journal|\\.corrupt\\.|sync-backups|\\.omni-install\\.json|\\.pg-sync-state\\.json)",
  ];

  console.log(`[Electron Packager] Packaging OmniFly Pro (Electron ${ELECTRON_VERSION}) for Windows x64...`);

  const electronZipDir = await ensureElectronZipDir();

  const packagerOptions = {
    dir: ROOT,
    name: APP_NAME,
    platform: "win32",
    arch: "x64",
    out: OUT_DIR,
    overwrite: true,
    electronVersion: ELECTRON_VERSION,
    electronZipDir,
    prune: false,
    ignore: ignorePatterns,
  };

  if (fs.existsSync(iconPath)) {
    packagerOptions.icon = iconPath;
  }

  let packager = await loadPackager();
  let appPaths;
  try {
    appPaths = await packager(packagerOptions);
  } catch (pkgErr) {
    console.warn(`[Electron Packager] Packager run failed (${pkgErr.message}). Retrying with a fresh isolated @electron/packager...`);
    packager = await loadPackager({ forceIsolated: true, cleanIsolated: true });
    appPaths = await packager(packagerOptions);
  }

  if (!appPaths || appPaths.length === 0) {
    throw new Error("Packager returned no output paths.");
  }

  const appPkgRoot = path.join(TARGET_DIR, "resources", "app");
  if (!fs.existsSync(appPkgRoot)) {
    throw new Error(`Packaged app directory not found at ${appPkgRoot}`);
  }

  ensureRuntimePackages(appPkgRoot, requiredRuntimePkgs);
  await ensureWindowsBetterSqlite3(appPkgRoot);
  await ensureCleanSeedDatabase(appPkgRoot);

  const missingPkgs = requiredRuntimePkgs.filter(
    (pkg) => !isValidPackageDir(path.join(appPkgRoot, "node_modules", pkg))
  );
  if (missingPkgs.length > 0) {
    throw new Error(
      `حزم التشغيل التالية مفقودة داخل node_modules: ${missingPkgs.join(", ")}. يرجى تشغيل "node scripts/safe-npm-install.mjs" أولاً ثم إعادة التغليف.`
    );
  }

  console.log(`\n=======================================================`);
  console.log(`✅ تم بناء وتجهيز تطبيق سطح المكتب بنجاح تام!`);
  console.log(`📁 المسار: ${TARGET_DIR}`);
  console.log(`🚀 ملف التشغيل: ${path.join(TARGET_DIR, `${APP_NAME}.exe`)}`);
  console.log(`=======================================================\n`);
}

main().catch((err) => {
  console.error("❌ Electron packaging failed:", err);
  process.exit(1);
});
