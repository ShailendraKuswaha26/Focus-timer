import { ConvexReactClient } from "convex/react";
import { isProduction } from "../../utils/environment";
import {
  PROD_CONVEX_URL,
  DEV_CONVEX_URL,
  isConfiguredConvexUrl,
  resolveConvexUrl,
} from "./convexOrigin";

export { PROD_CONVEX_URL, DEV_CONVEX_URL };

// Route production hostnames to prod Convex and local/preview/dev hostnames to dev Convex
const useProdConvex = import.meta.env.PROD && isProduction();
export const convexUrl = resolveConvexUrl(
  useProdConvex,
  {
    VITE_CONVEX_PROD_URL: import.meta.env.VITE_CONVEX_PROD_URL,
    VITE_CONVEX_DEV_URL: import.meta.env.VITE_CONVEX_DEV_URL,
    VITE_CONVEX_URL: import.meta.env.VITE_CONVEX_URL,
  },
  typeof window !== "undefined" ? (window as any).__CONVEX_URL__ : undefined
);

export const isConvexConfigured = isConfiguredConvexUrl(convexUrl);

export const convexSiteUrl = convexUrl
  ? convexUrl.replace(/\.convex\.cloud\/?$/, ".convex.site")
  : "";

// Disable Convex's default unsavedChangesWarning to avoid "Reload site? Changes you made may not be saved" prompts
export const convexClient = new ConvexReactClient(convexUrl, {
  unsavedChangesWarning: false,
});
