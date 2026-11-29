/**
 * Utility for detecting whether the application is running in production,
 * a Cloudflare preview deployment, or local development.
 */
export function isProduction(): boolean {
  if (typeof window === 'undefined') return true;

  // 1. Explicit build variable if set in Cloudflare / Vite
  if (import.meta.env.VITE_APP_ENV === 'production') return true;
  if (import.meta.env.VITE_APP_ENV === 'preview') return false;

  // 2. Hostname runtime detection
  const hostname = window.location.hostname.toLowerCase();

  // Local development
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '::1' ||
    hostname === '0.0.0.0' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.localhost')
  ) {
    return false;
  }

  // Cloudflare Workers default subdomains (*.workers.dev) are never production
  if (hostname.endsWith('.workers.dev')) {
    return false;
  }

  // Check subdomain/domain labels excluding the TLD so custom production domains
  // (e.g. "focus.namlos.studio") are treated as production while "focus-dev.namlos.studio" is not.
  const labels = hostname.split('.').slice(0, -1);
  const nonProdTokens = new Set(['dev', 'preview', 'stage', 'staging']);
  const hasNonProdLabel = labels.some((label) =>
    label.split('-').some((token) => nonProdTokens.has(token))
  );

  if (import.meta.env.PROD && !hasNonProdLabel) {
    return true;
  }
  return false;
}

export function isPreviewOrDev(): boolean {
  return !isProduction();
}

/**
 * Detects if the current user agent / device is mobile or touch-primary
 */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const uaData = (navigator as unknown as { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData && typeof uaData.mobile === 'boolean' && uaData.mobile) {
    return true;
  }
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return true;
  }
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints && navigator.maxTouchPoints > 1) {
    return true;
  }
  return false;
}
