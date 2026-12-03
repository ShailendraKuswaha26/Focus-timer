export interface AssetsBinding {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetsBinding;
}

const NOT_FOUND_HEADERS: Record<string, string> = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function isAssetPath(pathname: string): boolean {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Preserve raw pathname if percent-encoding is malformed
  }
  return decoded === '/assets' || decoded.startsWith('/assets/');
}

function createNotFoundResponse(method: string): Response {
  return new Response(method === 'HEAD' ? null : 'Not Found', {
    status: 404,
    headers: NOT_FOUND_HEADERS,
  });
}

export async function handleWorkerRequest(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  const url = new URL(request.url);

  if (isAssetPath(url.pathname)) {
    const assetResponse = await env.ASSETS.fetch(request);
    if (assetResponse.status === 404) {
      return createNotFoundResponse(request.method);
    }
    return assetResponse;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return createNotFoundResponse(request.method);
  }

  // SPA fallback: serve root index.html so public/_headers applies /* security headers
  // and default HTML revalidation Cache-Control without matching /assets/*.
  const indexRequest = new Request(new URL('/', request.url), {
    method: request.method,
    headers: request.headers,
  });
  return env.ASSETS.fetch(indexRequest);
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleWorkerRequest(request, env);
  },
};
