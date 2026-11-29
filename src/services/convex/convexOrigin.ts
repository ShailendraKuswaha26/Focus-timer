export const PROD_CONVEX_URL = 'https://acrobatic-oyster-97.convex.cloud';
export const DEV_CONVEX_URL = 'https://agile-seahorse-756.eu-west-1.convex.cloud';

export interface ConvexUrlEnv {
  VITE_CONVEX_PROD_URL?: string;
  VITE_CONVEX_DEV_URL?: string;
  VITE_CONVEX_URL?: string;
  VITE_APP_ENV?: string;
}

export function isConfiguredConvexUrl(url?: string | null): boolean {
  const normalized = url?.trim().toLowerCase();
  return Boolean(
    normalized &&
      !normalized.includes('dummy') &&
      !normalized.includes('proud-otter')
  );
}

export function resolveConvexUrl(
  useProdConvex: boolean,
  env: ConvexUrlEnv,
  windowOverride?: string | null
): string {
  const override = windowOverride?.trim();
  if (override) {
    return override;
  }

  const explicitProd = env.VITE_CONVEX_PROD_URL?.trim();
  const explicitDev = env.VITE_CONVEX_DEV_URL?.trim();
  const fallbackEnv = env.VITE_CONVEX_URL?.trim();
  const fallbackLower = fallbackEnv?.toLowerCase();

  if (useProdConvex) {
    return (
      explicitProd ||
      (fallbackEnv && !fallbackLower?.includes('agile-seahorse')
        ? fallbackEnv
        : PROD_CONVEX_URL)
    );
  }

  return (
    explicitDev ||
    (fallbackEnv && !fallbackLower?.includes('acrobatic-oyster')
      ? fallbackEnv
      : DEV_CONVEX_URL)
  );
}

export function resolveConvexPreconnectOrigin(
  mode: string,
  env: ConvexUrlEnv
): string | null {
  const useProdConvex =
    mode === 'production' && env.VITE_APP_ENV?.trim().toLowerCase() !== 'preview';
  const candidateUrl = resolveConvexUrl(useProdConvex, env);
  if (!isConfiguredConvexUrl(candidateUrl)) {
    return null;
  }
  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}
