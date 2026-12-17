import { useState, useEffect } from 'react';

const STORAGE_KEY = 'voidwalker_api_base_url';
const CHANGE_EVENT = 'voidwalker:api-base-changed';

export function isUnreachableLoopbackOverride(url: string): boolean {
  if (typeof window === 'undefined') return false;
  const pageIsRemoteHttps =
    window.location.protocol === 'https:' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1';
  if (!pageIsRemoteHttps) return false;
  return /^http:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(url.trim());
}

export function getApiBaseUrl(): string {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored !== null && stored.trim() !== '') {
      const cleaned = stored.trim().replace(/\/+$/, '');
      if (isUnreachableLoopbackOverride(cleaned)) {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        return cleaned;
      }
    }
  } catch {
    // ignore storage errors
  }
  const envUrl = import.meta.env.VITE_API_BASE_URL;
  if (typeof envUrl === 'string' && envUrl.trim() !== '') {
    const cleanedEnv = envUrl.trim().replace(/\/+$/, '');
    if (!isUnreachableLoopbackOverride(cleanedEnv)) {
      return cleanedEnv;
    }
  }
  return '';
}

export function setApiBaseUrl(nextUrl: string): void {
  const normalized = nextUrl.trim().replace(/\/+$/, '');
  try {
    if (!normalized) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, normalized);
    }
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: normalized }));
}

export function useApiBaseUrl(): string {
  const [baseUrl, setBaseUrl] = useState<string>(() => getApiBaseUrl());

  useEffect(() => {
    const handler = () => setBaseUrl(getApiBaseUrl());
    window.addEventListener(CHANGE_EVENT, handler);
    window.addEventListener('storage', handler);
    return () => {
      window.removeEventListener(CHANGE_EVENT, handler);
      window.removeEventListener('storage', handler);
    };
  }, []);

  return baseUrl;
}
