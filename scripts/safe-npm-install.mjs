import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

function run(cmd) {
  execSync(cmd, { cwd: ROOT, stdio: "inherit" });
}

function repairBrokenNodeModulesState() {
  const brokenHiddenLock = path.join(ROOT, "node_modules", ".package-lock.json");
  if (fs.existsSync(brokenHiddenLock)) {
    try {
      fs.rmSync(brokenHiddenLock, { force: true });
    } catch {}
  }

  const staleWasi = path.join(ROOT, "node_modules", "@tailwindcss", "oxide-wasm32-wasi");
  if (fs.existsSync(staleWasi)) {
    try {
      fs.rmSync(staleWasi, { recursive: true, force: true });
    } catch {}
  }
}

function main() {
  console.log("[Setup] Checking and installing npm dependencies...");
  try {
    run("npm install --legacy-peer-deps --no-audit --no-fund");
  } catch {
    console.warn("[Setup] Standard npm install failed. Repairing node_modules lock state and retrying with --ignore-scripts...");
    repairBrokenNodeModulesState();
    try {
      run("npm install --legacy-peer-deps --ignore-scripts --no-audit --no-fund");
    } catch {
      // Fallback: remove root package-lock.json mismatch if arborist hits stale optional paths on Windows
      const rootLock = path.join(ROOT, "package-lock.json");
      if (fs.existsSync(rootLock)) {
        console.warn("[Setup] Refreshing stale package-lock.json and retrying install...");
        fs.rmSync(rootLock, { force: true });
      }
      repairBrokenNodeModulesState();
      run("npm install --legacy-peer-deps --ignore-scripts --no-audit --no-fund");
    }
  }

  console.log("[Setup] Dependencies verified successfully.");
}

try {
  main();
} catch (err) {
  console.error("[Setup] Dependency installation failed:", err.message);
  process.exit(1);
}
