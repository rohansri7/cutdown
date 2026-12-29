import Constants from 'expo-constants';
import { File, Paths, UploadType } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const PORT = process.env.EXPO_PUBLIC_CUTDOWN_PORT ?? '8000';
type Connection = { base: string; token: string };
let conn: Connection | null = null;

export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }

const web = Platform.OS === 'web';
const store = {
  get: async (k: string) => web ? localStorage.getItem(k) : SecureStore.getItemAsync(k),
  set: async (k: string, v: string) => web ? localStorage.setItem(k, v) : SecureStore.setItemAsync(k, v),
};

/** Expo Go loads this app from the same computer Cutdown runs on, so its address is already known. */
export function guessAddress() {
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (host) return `${host}:${PORT}`;
  return web ? location.host : '';
}

async function call(base: string, path: string, init: RequestInit = {}, token = '') {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 12000);
  let r: Response;
  try {
    r = await fetch(`${base}/api${path}`, { ...init, signal: stop.signal, headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch {
    throw new ApiError('Can’t reach your computer. Check that Cutdown is running there and that both are on the same Wi-Fi.', 0);
  } finally { clearTimeout(timer); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(typeof body.detail === 'string' ? body.detail : 'Your computer refused that request.', r.status);
  return body;
}

export async function pair(address: string, code: string) {
  const base = 'http://' + address.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const { token } = await call(base, '/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
  conn = { base, token };
  await store.set('cutdown.connection', JSON.stringify(conn));
}

/** Reconnect with the saved token. The computer's address can change, so try the current one first. */
export async function reconnect() {
  const saved: Connection | null = JSON.parse((await store.get('cutdown.connection')) ?? 'null');
  if (!saved) return false;
  const guess = guessAddress(), bases = [...new Set([guess && `http://${guess}`, saved.base].filter(Boolean))];
  for (const base of bases) {
    try { await call(base, '/projects', {}, saved.token); conn = { base, token: saved.token }; return true; } catch {}
  }
  return false;
}

export function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (!conn) return Promise.reject(new ApiError('Not connected.', 401));
  return call(conn.base, path, body === undefined ? { method } : { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }, conn.token);
}

/** The video player can't always send headers, so its links carry the token. */
export const mediaUrl = (id: string, file: 'proxy.mp4' | 'export.mp4') => `${conn!.base}/api/projects/${id}/${file}?token=${encodeURIComponent(conn!.token)}`;

export async function upload(uri: string, name: string, onProgress: (x: number) => void): Promise<string> {
  const url = `${conn!.base}/api/projects?name=${encodeURIComponent(name)}`, headers = { Authorization: `Bearer ${conn!.token}` };
  let status: number, body: string;
  if (web) {
    const r = await fetch(url, { method: 'POST', headers, body: await (await fetch(uri)).blob() });
    status = r.status; body = await r.text();
  } else {
    try {
      ({ status, body } = await new File(uri).upload(url, {
        httpMethod: 'POST', uploadType: UploadType.BINARY_CONTENT, headers, mimeType: 'application/octet-stream', sessionType: 'foreground',
        onProgress: p => { if (p.totalBytes > 0) onProgress(p.bytesSent / p.totalBytes); },
      }));
    } catch { throw new ApiError('The upload stopped. Stay on the same Wi-Fi as your computer and keep the app open.', 0); }
  }
  let parsed: any = {};
  try { parsed = JSON.parse(body); } catch {}
  if (status >= 300 || !parsed.id) throw new ApiError(typeof parsed.detail === 'string' ? parsed.detail : 'The upload failed.', status);
  return parsed.id;
}

/** Copy the finished video to the phone and add it to the photo library. If the phone won't allow that, offer the share sheet. */
export async function saveToPhotos(id: string, onProgress: (x: number) => void) {
  if (web) { window.open(mediaUrl(id, 'export.mp4')); return true; }
  const { Asset, requestPermissionsAsync } = await import('expo-media-library');
  const ok = await requestPermissionsAsync(true);
  const file = new File(Paths.cache, `cutdown-${id.slice(0, 8)}-${Date.now()}.mp4`);
  try {
    await File.downloadFileAsync(mediaUrl(id, 'export.mp4'), file, { onProgress: p => { if (p.totalBytes > 0) onProgress(p.bytesWritten / p.totalBytes); } });
    try {
      if (!ok.granted) throw new Error('not allowed');
      await Asset.create(file.uri);
      return true;
    } catch {
      const { shareAsync } = await import('expo-sharing');
      await shareAsync(file.uri, { mimeType: 'video/mp4', UTI: 'public.mpeg-4' });
      return false;
    }
  } finally { if (file.exists) file.delete(); }
}
