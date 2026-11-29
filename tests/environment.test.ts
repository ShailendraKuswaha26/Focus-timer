// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { isPreviewOrDev, isProduction } from "../src/utils/environment";

function mockWindowHostname(hostname: string) {
  vi.stubGlobal("window", {
    location: { hostname },
  });
}

describe("environment hostname detection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("treats focus.namlos.studio as production when built for prod", () => {
    vi.stubEnv("PROD", true);
    mockWindowHostname("focus.namlos.studio");

    expect(isProduction()).toBe(true);
    expect(isPreviewOrDev()).toBe(false);
  });

  it("treats focus-dev.namlos.studio as non-production", () => {
    vi.stubEnv("PROD", true);
    mockWindowHostname("focus-dev.namlos.studio");

    expect(isProduction()).toBe(false);
    expect(isPreviewOrDev()).toBe(true);
  });

  it("treats all *.workers.dev hostnames as non-production", () => {
    vi.stubEnv("PROD", true);

    for (const host of [
      "focus-timer.sondrelassen.workers.dev",
      "dev-focus-timer.sondrelassen.workers.dev",
      "feature-xyz-focus-timer.sondrelassen.workers.dev",
    ]) {
      mockWindowHostname(host);
      expect(isProduction()).toBe(false);
      expect(isPreviewOrDev()).toBe(true);
    }
  });

  it("treats localhost and loopback addresses as non-production", () => {
    vi.stubEnv("PROD", true);

    for (const host of ["localhost", "127.0.0.1", "[::1]", "app.localhost"]) {
      mockWindowHostname(host);
      expect(isProduction()).toBe(false);
    }
  });

  it("honors explicit VITE_APP_ENV override", () => {
    vi.stubEnv("PROD", true);
    mockWindowHostname("focus.namlos.studio");
    vi.stubEnv("VITE_APP_ENV", "preview");
    expect(isProduction()).toBe(false);

    mockWindowHostname("focus-dev.namlos.studio");
    vi.stubEnv("VITE_APP_ENV", "production");
    expect(isProduction()).toBe(true);
  });
});
