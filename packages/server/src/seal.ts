import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** AES-256-GCM sealing with a key derived from a server secret: the client can carry the value but not read or forge it. */
export function sealer(secret: string) {
  const key = createHash('sha256').update(secret).digest();
  return {
    seal(v: unknown) {
      const iv = randomBytes(12);
      const ci = createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([ci.update(JSON.stringify(v)), ci.final()]);
      return Buffer.concat([iv, ci.getAuthTag(), enc]).toString('base64url');
    },
    open<T>(raw: string): T | null {
      try {
        const b = Buffer.from(raw, 'base64url');
        const de = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
        de.setAuthTag(b.subarray(12, 28));
        return JSON.parse(Buffer.concat([de.update(b.subarray(28)), de.final()]).toString());
      } catch { return null; }
    },
  };
}
