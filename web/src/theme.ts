import { useEffect, useState } from 'react';

// Light, dark, or follow the device. The choice is a per-device convenience, so it lives in
// localStorage; index.html applies it before first paint so the page never flashes.
export type Theme = 'system' | 'light' | 'dark';
const KEY = 'promisetrack-theme';
const media = () => matchMedia('(prefers-color-scheme: dark)');

function saved(): Theme {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system'; } catch { return 'system'; }
}
function apply(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && media().matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#151a33' : '#ffffff');
  return dark;
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(saved);
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  useEffect(() => {
    setDark(apply(theme));
    const m = media();
    const follow = () => setDark(apply(theme));
    const sync = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
    m.addEventListener('change', follow);
    addEventListener('promisetrack-theme', sync);
    return () => { m.removeEventListener('change', follow); removeEventListener('promisetrack-theme', sync); };
  }, [theme]);
  const choose = (next: Theme) => {
    try { if (next === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, next); } catch { /* private mode: still applies for this visit */ }
    dispatchEvent(new CustomEvent('promisetrack-theme', { detail: next }));
  };
  return { theme, dark, choose };
}
