import crypto from "node:crypto";
import zlib from "node:zlib";

const BRANCH_CODE_SECRET =
  process.env.OMNIFLY_BRANCH_CODE_SECRET || "OMNIFLY-PRO-ENTERPRISE-DEVELOPER-SECRET-KEY-2027";
const BRANCH_AES_KEY = crypto.createHash("sha256").update(BRANCH_CODE_SECRET).digest();

export interface BranchConnectPayload {
  type: string;
  branch_id: number;
  branch_name?: string;
  branch_code?: string;
  city?: string;
  manager_username?: string;
  manager_password?: string;
  tenant_id?: number;
  created_at?: string;
  nonce?: string;
}

export function encryptBranchCode(payload: BranchConnectPayload): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", BRANCH_AES_KEY, iv);
  const compressed = zlib.deflateRawSync(Buffer.from(JSON.stringify(payload), "utf8"));
  const encryptedBuf = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([iv, tag, encryptedBuf]).toString("base64url");
  return `OMNI-BRANCH.${packed}`;
}

export function decryptBranchCode(token: string): BranchConnectPayload | null {
  if (!token || typeof token !== "string") return null;
  const raw = token.trim().replace(/[\r\n\t\s]+/g, "");
  if (!raw.toUpperCase().startsWith("OMNI-BRANCH.")) return null;
  try {
    const body = raw.substring(raw.indexOf(".") + 1);
    const buf = Buffer.from(body, "base64url");
    if (buf.length > 28) {
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const enc = buf.subarray(28);
      const decipher = crypto.createDecipheriv("aes-256-gcm", BRANCH_AES_KEY, iv);
      decipher.setAuthTag(tag);
      const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
      const inflated = zlib.inflateRawSync(dec).toString("utf8");
      return JSON.parse(inflated);
    }
  } catch {}
  return null;
}
