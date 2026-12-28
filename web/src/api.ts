import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const res = await fetch('/api' + path, {
    method, headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong. Try again.');
  return data;
}

// Loads data, and loads it again whenever `version` changes.
export function useData<T>(path: string, version: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    api<T>(path).then((d) => { if (current) { setData(d); setError(''); } }, (e) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [path, version]);
  return { data, error };
}

export interface Job { id: string; state: 'queued' | 'running' | 'done' | 'failed'; progress: string; result: any; error: string | null; kind: string }

// Follows one run until it ends. The work continues on the server even if this page closes.
export function useJob(onEnd: (job: Job) => void) {
  const [job, setJob] = useState<Job | null>(null);
  const end = useRef(onEnd);
  end.current = onEnd;
  const follow = useCallback(async (id: string) => {
    for (let failures = 0; ; ) {
      try {
        const now = await api<Job>(`/jobs/${id}`);
        failures = 0;
        if (now.state === 'done' || now.state === 'failed') { setJob(null); end.current(now); return; }
        setJob(now);
      } catch (e: any) {
        if (e.status === 401 || ++failures > 20) { setJob(null); end.current({ state: 'failed', error: e.message } as Job); return; }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }, []);
  return { job, follow };
}

export function useRoute() {
  const read = () => location.hash.replace(/^#/, '') || '/';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const change = () => { setRoute(read()); window.scrollTo(0, 0); };
    addEventListener('hashchange', change);
    return () => removeEventListener('hashchange', change);
  }, []);
  return route;
}

export const money = (cents: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
const at = (d: string) => new Date(d + 'T00:00:00Z');
export const day = (d: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(at(d));
export const addDays = (d: string, n: number) => new Date(at(d).getTime() + n * 864e5).toISOString().slice(0, 10);
export const weekday = (d: string) => at(d).getUTCDay();
