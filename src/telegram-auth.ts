import { createHmac, timingSafeEqual } from 'node:crypto';

export type Identity = { id: string; name: string; username?:string };

export function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyInitData(raw: string, token: string, now = Date.now()): Identity | null {
  if (!raw || raw.length > 8192 || !token) return null;
  const params = new URLSearchParams(raw);
  if (new Set(params.keys()).size !== [...params.keys()].length) return null;
  const hash = params.get('hash') ?? '';
  params.delete('hash');
  params.sort();
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const actual = createHmac('sha256', secret).update([...params].map(([k, v]) => k + '=' + v).join('\n')).digest('hex');
  const seconds = Number(params.get('auth_date'));
  if (!equal(hash, actual) || !Number.isSafeInteger(seconds) || seconds * 1000 > now + 30_000 || now - seconds * 1000 > 43_200_000) return null;
  try {
    const user = JSON.parse(params.get('user') ?? 'null');
    if (!Number.isSafeInteger(user?.id) || user.id <= 0 || typeof user.first_name !== 'string') return null;
    const username = typeof user.username === 'string' && /^[a-zA-Z0-9_]{1,32}$/.test(user.username) ? user.username : undefined;
    return { id: String(user.id), name: [user.first_name, user.last_name].filter(part => typeof part === 'string').join(' ').trim().slice(0, 100) || 'Гость',
      ...(username ? {username} : {}) };
  } catch { return null; }
}
