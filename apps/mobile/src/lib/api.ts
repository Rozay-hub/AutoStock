import Constants from 'expo-constants';

const DEFAULT_API_URL = 'https://autostockapi-production.up.railway.app';

function normalizeApiUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return DEFAULT_API_URL;
  const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${pathname}`;
  } catch {
    return DEFAULT_API_URL;
  }
}

const API_URL = normalizeApiUrl(
  process.env.EXPO_PUBLIC_API_URL ||
  (Constants.expoConfig?.extra as any)?.apiUrl ||
  DEFAULT_API_URL
);

console.log(`[AutoStock Mobile] API base URL: ${API_URL}`);

export function getApiUrl(): string { return API_URL; }

export async function apiPost<T = any>(path: string, body: any, token?: string): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err: any = await res.json().catch(() => ({ message: `Request failed (${res.status})` }));
    throw new Error(err.message || `Request failed (${res.status})`);
  }

  return res.json() as Promise<T>;
}

export async function checkOnline(): Promise<boolean> {
  const healthUrl = `${API_URL}/health`;
  try {
    if (typeof AbortController !== 'undefined') {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(healthUrl, { method: 'GET', signal: controller.signal });
        return res.ok;
      } finally {
        clearTimeout(timeout);
      }
    }

    const res = await fetch(healthUrl, { method: 'GET' });
    return res.ok;
  } catch {
    return false;
  }
}
