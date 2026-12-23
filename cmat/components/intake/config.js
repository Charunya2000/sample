// In Next.js, NEXT_PUBLIC_* values are build-time inlined. The portal proxy keeps credentials server-side.
export const BACKEND_URL_STORAGE_KEY = 'cmat.backend-api-base';
export const DIRECT_BACKEND_EXAMPLE_URL = 'http://localhost:8000/extract-profile';

const DEFAULT_API_URL = '/api/cmat/extract-profile';
export const INGESTION_API_URL =
  process.env.NEXT_PUBLIC_CMAT_API_URL || DEFAULT_API_URL;
export const DEFAULT_LOCAL_INGESTION_API_URL = INGESTION_API_URL;

export const INTAKE_MODE =
  process.env.NEXT_PUBLIC_INTAKE_MODE || 'llm-extraction';
export const INGESTION_API_KEY = '';
export const SUMMARY_API_URL = process.env.NEXT_PUBLIC_SUMMARY_API_URL || '';
export const SUMMARY_API_KEY = '';
export const ENABLE_LLM_SUMMARY = process.env.NEXT_PUBLIC_ENABLE_LLM_SUMMARY === 'true';

export function isDirectBackendUrl(url) {
  return /\/extract(?:-profile)?\/?$/i.test(String(url || '').trim());
}

export function getIngestionApiUrl() {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const stored = String(
        window.localStorage.getItem(BACKEND_URL_STORAGE_KEY) || ''
      ).trim();
      if (stored) return stored;
    } catch {}
  }
  return INGESTION_API_URL;
}

export function setStoredIngestionApiUrl(url = '') {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const clean = String(url || '')
      .trim()
      .replace(/\/+$/, '');
    if (!clean || clean === INGESTION_API_URL)
      window.localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
    else window.localStorage.setItem(BACKEND_URL_STORAGE_KEY, clean);
  } catch {}
}

// ...existing concept exports...
