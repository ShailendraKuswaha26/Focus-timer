// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import worker, { handleWorkerRequest, type WorkerEnv } from '../worker/index';

function createMockEnv(handler: (req: Request) => Response | Promise<Response>): {
  env: WorkerEnv;
  fetchMock: ReturnType<typeof vi.fn>;
} {
  const fetchMock = vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    return handler(req);
  });
  return {
    env: { ASSETS: { fetch: fetchMock } },
    fetchMock,
  };
}

describe('BUG-6 regression: Cloudflare Worker /assets/* 404 & SPA fallback handling', () => {
  it('returns 404 Not Found with Cache-Control: no-store for missing /assets/* across all Sec-Fetch-Mode values', async () => {
    const modes: Array<string | undefined> = ['cors', 'no-cors', 'navigate', undefined];

    for (const mode of modes) {
      const { env } = createMockEnv(() => {
        // Simulate assets.worker.js returning 404 stamped with /assets/* immutable header
        return new Response('Not Found', {
          status: 404,
          headers: {
            'Cache-Control': 'public, max-age=31536000, immutable',
          },
        });
      });

      const headers = new Headers();
      if (mode) headers.set('Sec-Fetch-Mode', mode);
      const req = new Request('https://focus.example.com/assets/nonexistent-deadbeef.js', {
        method: 'GET',
        headers,
      });

      const res = await handleWorkerRequest(req, env);
      expect(res.status).toBe(404);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('Cache-Control')).not.toContain('immutable');
      expect(res.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(await res.text()).toBe('Not Found');
    }
  });

  it('handles percent-encoded /assets/* paths and HEAD requests with 404 and empty body', async () => {
    const { env } = createMockEnv(() => new Response('Not Found', { status: 404 }));

    const encodedReq = new Request('https://focus.example.com/%61ssets/missing.js', {
      method: 'HEAD',
    });
    const res = await handleWorkerRequest(encodedReq, env);
    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.text()).toBe('');
  });

  it('passes through existing /assets/* 200 responses with immutable Cache-Control intact', async () => {
    const { env } = createMockEnv(() => {
      return new Response('console.log("ok");', {
        status: 200,
        headers: {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    });

    const req = new Request('https://focus.example.com/assets/vendor-react-abc123.js');
    const res = await worker.fetch(req, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(await res.text()).toBe('console.log("ok");');
  });

  it('serves root index.html via ASSETS binding for SPA routes like /settings', async () => {
    const { env, fetchMock } = createMockEnv((req) => {
      expect(new URL(req.url).pathname).toBe('/');
      return new Response('<!doctype html><html></html>', {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=0, must-revalidate',
          'X-Frame-Options': 'DENY',
        },
      });
    });

    const req = new Request('https://focus.example.com/settings?tab=notifications', {
      method: 'GET',
      headers: { 'Sec-Fetch-Mode': 'navigate' },
    });
    const res = await handleWorkerRequest(req, env);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=0, must-revalidate');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('returns 404 with Cache-Control: no-store for non-GET/HEAD requests to unknown routes', async () => {
    const { env, fetchMock } = createMockEnv(() => new Response('should not be called'));
    const req = new Request('https://focus.example.com/settings', { method: 'POST' });

    const res = await handleWorkerRequest(req, env);
    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
