const KEY = 'tms_token';
// Empty = same server (default). On Vercel set VITE_API_URL=https://your-backend.onrender.com
export const API = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '') + '/api';
export const getToken = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const setToken = (t) => { try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch { /* storage unavailable */ } };

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401 && !path.startsWith('/auth/login')) { setToken(null); window.location.reload(); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
/** Download / open a protected file (PDF, Excel) with the auth header. */
export async function openFile(path, filename, open = false) {
  const res = await fetch(API + path, { headers: { Authorization: 'Bearer ' + getToken() } });
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Download failed'); }
  const url = URL.createObjectURL(await res.blob());
  if (open) window.open(url, '_blank'); else { const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export const money = (n) => (n == null || n === '' ? '' : Number(n).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const dt = (s) => (s ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '');
