import crypto from "node:crypto";

export const PROCESS_LOCK_OWNER_ID = `worker-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;

export function ensureSchedulerLockTable(targetDb: any): void {
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS scheduler_locks (
      job_key TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      locked_until INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    )
  `);
}

export function acquireSchedulerLock(
  targetDb: any,
  jobKey: string,
  ownerId: string = PROCESS_LOCK_OWNER_ID,
  ttlSeconds = 60
): boolean {
  if (!targetDb || !jobKey || !ownerId) return false;
  ensureSchedulerLockTable(targetDb);

  const nowMs = Date.now();
  const expiresAtMs = nowMs + Math.max(5, ttlSeconds) * 1000;

  return Boolean(
    targetDb.transaction(() => {
      const existing = targetDb
        .prepare("SELECT owner_id, locked_until FROM scheduler_locks WHERE job_key = ?")
        .get(jobKey) as { owner_id: string; locked_until: number } | undefined;

      if (!existing || Number(existing.locked_until || 0) <= nowMs || existing.owner_id === ownerId) {
        targetDb
          .prepare(
            `INSERT INTO scheduler_locks (job_key, owner_id, locked_until, updated_at)
             VALUES (?, ?, ?, datetime('now', 'localtime'))
             ON CONFLICT(job_key) DO UPDATE SET
               owner_id = excluded.owner_id,
               locked_until = excluded.locked_until,
               updated_at = datetime('now', 'localtime')`
          )
          .run(jobKey, ownerId, expiresAtMs);
        return true;
      }
      return false;
    })()
  );
}

export function releaseSchedulerLock(
  targetDb: any,
  jobKey: string,
  ownerId: string = PROCESS_LOCK_OWNER_ID
): void {
  if (!targetDb || !jobKey || !ownerId) return;
  try {
    ensureSchedulerLockTable(targetDb);
    targetDb
      .prepare("DELETE FROM scheduler_locks WHERE job_key = ? AND owner_id = ?")
      .run(jobKey, ownerId);
  } catch {}
}
