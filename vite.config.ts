import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {
  resolveConvexPreconnectOrigin,
  type ConvexUrlEnv,
} from './src/services/convex/convexOrigin.ts';

function convexPreconnectPlugin(mode: string, env: ConvexUrlEnv): Plugin {
  const convexOrigin = resolveConvexPreconnectOrigin(mode, env);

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
      convexPreconnectPlugin(mode, env),
    ],
    server: {
      port: 5173,
    },
  };
});
