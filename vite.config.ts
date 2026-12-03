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

function fontPreloadPlugin(): Plugin {
  return {
    name: 'font-preload',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        if (!ctx.bundle) return [];
        const base = '/';
        return Object.values(ctx.bundle)
          .filter(
            (item) => item.type === 'asset' && item.fileName.endsWith('.woff2')
          )
          .sort((a, b) => a.fileName.localeCompare(b.fileName))
          .map((asset) => ({
            tag: 'link',
            attrs: {
              rel: 'preload',
              href: `${base}${asset.fileName}`,
              as: 'font',
              type: 'font/woff2',
              crossorigin: '',
            },
            injectTo: 'head' as const,
          }));
      },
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
      fontPreloadPlugin(),
    ],
    server: {
      port: 5173,
    },
  };
});
