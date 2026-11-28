import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function convexPreconnectPlugin(convexUrl?: string): Plugin {
  let convexOrigin: string | null = null;
  if (convexUrl) {
    try {
      const parsed = new URL(convexUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        convexOrigin = parsed.origin;
      }
    } catch {
      convexOrigin = null;
    }
  }

  return {
    name: 'convex-preconnect',
    transformIndexHtml() {
      if (!convexOrigin) return [];
      return [
        {
          tag: 'link',
          attrs: { rel: 'preconnect', href: convexOrigin, crossorigin: '' },
          injectTo: 'head-prepend',
        },
        {
          tag: 'link',
          attrs: { rel: 'dns-prefetch', href: convexOrigin },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    plugins: [
      react(),
      tailwindcss(),
      convexPreconnectPlugin(env.VITE_CONVEX_URL),
    ],
    server: {
      port: 5173,
    },
  };
});
