import { createHash } from 'node:crypto';
export const id = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
export function redact(s: string) {
  return s
    .replace(
      /(\b(?:[a-z0-9_]*(?:api[_-]?key|token|secret|password|private_key|access_key)|authorization|x-api-key)\b["']?\s*[:=]\s*)(["'])(?:\\.|(?!\2)[^\r\n\\])*\2/gi,
      '$1$2[REDACTED]$2',
    )
    .replace(
      /sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|Bearer\s+[A-Za-z0-9._~+/-]{16,}=*|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/gi,
      '[REDACTED]',
    )
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1')
    .replace(
      /(\b(?:[a-z0-9_]*?(?:api[_-]?key|token|secret|password|private_key|access_key|auth_token)|authorization|x-api-key)\b\\?["']?\s*[:=]\s*\\?["']?)(?:Basic\s+|Bearer\s+)?(?:\[REDACTED\]|[^\s&,"'\\;}\]]+)/gi,
      '$1[REDACTED]',
    )
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      '[REDACTED]',
    );
}
export function clean<T>(x: T): T {
  if (typeof x === 'string') return redact(x) as T;
  if (Array.isArray(x)) return x.map(clean) as T;
  if (x && typeof x === 'object')
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [redact(k), clean(v)])) as T;
  return x;
}
