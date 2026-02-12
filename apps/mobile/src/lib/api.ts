import Constants from 'expo-constants';

const API_URL = (Constants.expoConfig?.extra as any)?.apiUrl || 'https://autostockapi-production.up.railway.app';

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
  try {
    const res = await fetch(`${API_URL}/health`, { method: 'GET', signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}
