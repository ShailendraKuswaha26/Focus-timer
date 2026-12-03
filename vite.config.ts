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
  let base = '/';

  return {
    name: 'font-preload',
    configResolved(config) {
      base = config.base.endsWith('/') ? config.base : `${config.base}/`;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        if (!ctx.bundle) return [];
        return Object.values(ctx.bundle)
          .filter(
            (item) => item.type === 'asset' && item.fileName.endsWith('.woff2')
          )
          .sort((a, b) => a.fileName.localeCompare(b.fileName))
          .map((asset) => {
            const normalizedFileName = asset.fileName.replace(/^\/+/, '');
            return {
              tag: 'link',
              attrs: {
                rel: 'preload',
                href: `${base}${normalizedFileName}`,
                as: 'font',
                type: 'font/woff2',
                crossorigin: '',
              },
              injectTo: 'head' as const,
            };
          });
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
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-convex',
                test: /node_modules[\\/](convex|@convex-dev)[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-icons',
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 10,
              },
            ],
          },
        },
      },
    },
    server: {
      port: 5173,
    },
  };
});
