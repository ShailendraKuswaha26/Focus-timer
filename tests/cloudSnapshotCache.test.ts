// @vitest-environment node
import { describe, it, expect, beforeEach } from "vitest";
import {
  CLOUD_SNAPSHOT_STORAGE_KEY,
  CloudTimerSnapshot,
  clearCloudSnapshot,
  patchCloudSnapshot,
  projectCachedTimerState,
  readCloudSnapshot,
} from "../src/services/storage/cloudSnapshotCache";
import {
  INACTIVITY_THRESHOLD_MS,
  LAST_DAY_RESET_STORAGE_KEY,
  getLogicalDayKey,
} from "../src/utils/newDayCheck";
import { DEFAULT_SETTINGS } from "../src/types/settings";
import { Tag } from "../src/types/tag";
import { UserProfile } from "../src/types/user";

const storageMap = new Map<string, string>();
let shouldThrowOnGet = false;
let shouldThrowOnSet = false;
let shouldThrowOnRemove = false;

const mockLocalStorage: Storage = {
  getItem(key: string) {
    if (shouldThrowOnGet) throw new Error("Storage read failed");
    return storageMap.has(key) ? storageMap.get(key)! : null;
  },
  setItem(key: string, value: string) {
    if (shouldThrowOnSet) throw new Error("QuotaExceededError");
    storageMap.set(key, String(value));
  },
  removeItem(key: string) {
    if (shouldThrowOnRemove) throw new Error("Storage remove failed");
    storageMap.delete(key);
  },
  clear() {
    storageMap.clear();
  },
  key(index: number) {
    return Array.from(storageMap.keys())[index] ?? null;
  },
  get length() {
    return storageMap.size;
  },
};

Object.defineProperty(globalThis, "localStorage", {
  value: mockLocalStorage,
  configurable: true,
});
Object.defineProperty(globalThis, "window", {
  value: { localStorage: mockLocalStorage },
  configurable: true,
});

const SAMPLE_PROFILE: UserProfile = {
  id: "user-A",
  email: "alice@example.com",
  displayName: "Alice",
  avatarUrl: "https://example.com/avatar.png",
  avatarEmoji: "🚀",
  dailyGoalMinutes: 180,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const SAMPLE_TAGS: Tag[] = [
  {
    id: "tag-custom-1",
    name: "Writing",
    color: "#1E88E5",
    isArchived: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
];

const SAMPLE_TIMER: CloudTimerSnapshot = {
  sessionType: "WORK",
  status: "IDLE",
  currentCycle: 2,
  remainingSeconds: 2400,
  totalSeconds: 2400,
  targetEndTime: null,
  activeTagId: "tag-custom-1",
  updatedAtMs: 1_700_000_000_000,
  lastResetDayKey: "2026-11-28",
};

describe("cloudSnapshotCache", () => {
  beforeEach(() => {
    storageMap.clear();
    shouldThrowOnGet = false;
    shouldThrowOnSet = false;
    shouldThrowOnRemove = false;
  });

  describe("readCloudSnapshot / patchCloudSnapshot / clearCloudSnapshot", () => {
    it("round-trips and incrementally merges slices for a matching userId", () => {
      patchCloudSnapshot("user-A", {
        profile: SAMPLE_PROFILE,
        settings: {
          workDurationMinutes: 40,
          shortBreakDurationMinutes: 8,
          longBreakDurationMinutes: 20,
          longBreakInterval: 4,
          autoStartBreaks: true,
          autoStartPomodoros: false,
          soundVolume: 0.8,
          soundEnabled: false,
          keepAwake: true,
        },
        tags: SAMPLE_TAGS,
      });

      patchCloudSnapshot("user-A", {
        activeTagId: "tag-custom-1",
        timer: SAMPLE_TIMER,
      });

      const snap = readCloudSnapshot("user-A");
      expect(snap).not.toBeNull();
      expect(snap?.version).toBe(1);
      expect(snap?.userId).toBe("user-A");
      expect(snap?.profile?.displayName).toBe("Alice");
      expect(snap?.settings?.workDurationMinutes).toBe(40);
      expect(snap?.settings?.soundEnabled).toBe(false);
      expect("notificationsEnabled" in (snap?.settings ?? {})).toBe(false);
      expect(snap?.tags).toHaveLength(1);
      expect(snap?.tags?.[0].id).toBe("tag-custom-1");
      expect(snap?.activeTagId).toBe("tag-custom-1");
      expect(snap?.timer).toEqual(SAMPLE_TIMER);
    });

    it("supports explicitly deleting a slice with undefined while preserving activeTagId: null", () => {
      patchCloudSnapshot("user-A", {
        activeTagId: "tag-custom-1",
        timer: SAMPLE_TIMER,
      });

      patchCloudSnapshot("user-A", {
        activeTagId: null,
        timer: undefined,
      });

      const snap = readCloudSnapshot("user-A");
      expect(snap).not.toBeNull();
      expect(snap?.activeTagId).toBeNull();
      expect(snap?.timer).toBeUndefined();
    });

    it("enforces cross-account isolation on read and write", () => {
      patchCloudSnapshot("user-A", {
        profile: SAMPLE_PROFILE,
        tags: SAMPLE_TAGS,
        activeTagId: "tag-custom-1",
      });

      expect(readCloudSnapshot("user-B")).toBeNull();
      expect(readCloudSnapshot(null)).toBeNull();

      // Patching as user-B must discard user-A's fields instead of merging them
      patchCloudSnapshot("user-B", { activeTagId: "tag-b" });

      expect(readCloudSnapshot("user-A")).toBeNull();
      const snapB = readCloudSnapshot("user-B");
      expect(snapB?.userId).toBe("user-B");
      expect(snapB?.activeTagId).toBe("tag-b");
      expect(snapB?.profile).toBeUndefined();
      expect(snapB?.tags).toBeUndefined();
    });

    it("returns null safely on malformed JSON, wrong version, or invalid envelope", () => {
      storageMap.set(CLOUD_SNAPSHOT_STORAGE_KEY, "{not-valid-json");
      expect(readCloudSnapshot("user-A")).toBeNull();

      storageMap.set(CLOUD_SNAPSHOT_STORAGE_KEY, JSON.stringify([1, 2, 3]));
      expect(readCloudSnapshot("user-A")).toBeNull();

      storageMap.set(
        CLOUD_SNAPSHOT_STORAGE_KEY,
        JSON.stringify({ version: 2, userId: "user-A", savedAtMs: Date.now() })
      );
      expect(readCloudSnapshot("user-A")).toBeNull();

      storageMap.set(
        CLOUD_SNAPSHOT_STORAGE_KEY,
        JSON.stringify({ version: 1, userId: 12345, savedAtMs: Date.now() })
      );
      expect(readCloudSnapshot("user-A")).toBeNull();
    });

    it("sanitizes corrupted nested fields without crashing", () => {
      storageMap.set(
        CLOUD_SNAPSHOT_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          userId: "user-A",
          savedAtMs: 1_700_000_000_000,
          settings: { workDurationMinutes: -50, soundVolume: 99, notificationsEnabled: true },
          tags: [
            { id: "ok", name: "  Valid  ", color: "not-a-hex", isArchived: 0 },
            { id: "", name: "Invalid empty id" },
          ],
          timer: { sessionType: "INVALID", status: "IDLE" },
        })
      );

      const snap = readCloudSnapshot("user-A");
      expect(snap).not.toBeNull();
      expect(snap?.settings?.workDurationMinutes).toBe(DEFAULT_SETTINGS.workDurationMinutes);
      expect(snap?.settings?.soundVolume).toBe(1);
      expect("notificationsEnabled" in (snap?.settings ?? {})).toBe(false);
      expect(snap?.tags).toHaveLength(1);
      expect(snap?.tags?.[0].name).toBe("Valid");
      expect(snap?.tags?.[0].color).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(snap?.timer).toBeUndefined();
    });

    it("clearCloudSnapshot removes the storage key", () => {
      patchCloudSnapshot("user-A", { activeTagId: "tag-custom-1" });
      expect(storageMap.has(CLOUD_SNAPSHOT_STORAGE_KEY)).toBe(true);

      clearCloudSnapshot();
      expect(storageMap.has(CLOUD_SNAPSHOT_STORAGE_KEY)).toBe(false);
      expect(readCloudSnapshot("user-A")).toBeNull();
    });

    it("catches storage access/quota errors silently", () => {
      shouldThrowOnSet = true;
      expect(() => patchCloudSnapshot("user-A", { activeTagId: "tag-1" })).not.toThrow();

      shouldThrowOnSet = false;
      patchCloudSnapshot("user-A", { activeTagId: "tag-1" });

      shouldThrowOnGet = true;
      expect(readCloudSnapshot("user-A")).toBeNull();

      shouldThrowOnRemove = true;
      expect(() => clearCloudSnapshot()).not.toThrow();
    });
  });

  describe("projectCachedTimerState", () => {
    it("computes live remainingSeconds for an active RUNNING timer and forces updatedAtMs: 0 and timerRunId: null", () => {
      const nowMs = new Date(2026, 10, 28, 12, 0, 0).getTime();
      const timer: CloudTimerSnapshot = {
        sessionType: "WORK",
        status: "RUNNING",
        currentCycle: 2,
        remainingSeconds: 1800,
        totalSeconds: 2400,
        targetEndTime: nowMs + 600_400, // 600.4s -> ceil = 601
        activeTagId: "tag-custom-1",
        updatedAtMs: nowMs - 60_000,
      };

      const projected = projectCachedTimerState(timer, 40, nowMs);
      expect(projected.status).toBe("RUNNING");
      expect(projected.sessionType).toBe("WORK");
      expect(projected.currentCycle).toBe(2);
      expect(projected.remainingSeconds).toBe(601);
      expect(projected.totalSeconds).toBe(2400);
      expect(projected.targetEndTime).toBe(timer.targetEndTime);
      expect(projected.updatedAtMs).toBe(0);
      expect(projected.timerRunId).toBeNull();
      expect(storageMap.size).toBe(0);
    });

    it("clamps a RUNNING timer expired <= 15 minutes ago to remainingSeconds: 0 without mutating storage", () => {
      const nowMs = new Date(2026, 10, 28, 12, 5, 0).getTime();
      const targetEndTime = nowMs - 5 * 60 * 1000; // 5m ago
      const timer: CloudTimerSnapshot = {
        sessionType: "WORK",
        status: "RUNNING",
        currentCycle: 1,
        remainingSeconds: 10,
        totalSeconds: 1500,
        targetEndTime,
        activeTagId: "tag-custom-1",
        updatedAtMs: targetEndTime - 1500_000,
      };

      const projected = projectCachedTimerState(timer, 25, nowMs);
      expect(projected.status).toBe("RUNNING");
      expect(projected.remainingSeconds).toBe(0);
      expect(projected.targetEndTime).toBe(targetEndTime);
      expect(projected.updatedAtMs).toBe(0);
      expect(projected.timerRunId).toBeNull();
      expect(storageMap.size).toBe(0);
    });

    it("projects a RUNNING timer expired > 15 minutes ago on the same day to IDLE", () => {
      const nowMs = new Date(2026, 10, 28, 14, 0, 0).getTime();
      const targetEndTime = nowMs - 20 * 60 * 1000; // 20m ago, same day
      const timer: CloudTimerSnapshot = {
        sessionType: "SHORT_BREAK",
        status: "RUNNING",
        currentCycle: 3,
        remainingSeconds: 10,
        totalSeconds: 300,
        targetEndTime,
        activeTagId: "tag-custom-1",
        updatedAtMs: targetEndTime - 300_000,
      };

      const projected = projectCachedTimerState(timer, 40, nowMs);
      expect(projected.status).toBe("IDLE");
      expect(projected.sessionType).toBe("SHORT_BREAK");
      expect(projected.currentCycle).toBe(3);
      expect(projected.remainingSeconds).toBe(300);
      expect(projected.totalSeconds).toBe(300);
      expect(projected.targetEndTime).toBeNull();
      expect(projected.updatedAtMs).toBe(0);
    });

    it("resets a RUNNING timer expired > 15 minutes ago from a previous logical day to WORK / IDLE / cycle 1", () => {
      const targetEndTime = new Date(2026, 10, 27, 22, 0, 0).getTime();
      const nowMs = new Date(2026, 10, 28, 9, 0, 0).getTime();
      const timer: CloudTimerSnapshot = {
        sessionType: "SHORT_BREAK",
        status: "RUNNING",
        currentCycle: 3,
        remainingSeconds: 100,
        totalSeconds: 300,
        targetEndTime,
        activeTagId: "tag-custom-1",
        updatedAtMs: targetEndTime - 300_000,
      };

      const projected = projectCachedTimerState(timer, 40, nowMs);
      expect(projected.status).toBe("IDLE");
      expect(projected.sessionType).toBe("WORK");
      expect(projected.currentCycle).toBe(1);
      expect(projected.remainingSeconds).toBe(2400);
      expect(projected.totalSeconds).toBe(2400);
      expect(projected.targetEndTime).toBeNull();
      expect(projected.updatedAtMs).toBe(0);
    });

    it("projects a previous-day PAUSED or SHORT_BREAK timer inactive >= INACTIVITY_THRESHOLD_MS to WORK / IDLE / cycle 1 without writing LAST_DAY_RESET_STORAGE_KEY", () => {
      const yesterdayEvening = new Date(2026, 10, 27, 21, 0, 0).getTime();
      const thisMorning = new Date(2026, 10, 28, 8, 30, 0).getTime();

      const timer: CloudTimerSnapshot = {
        sessionType: "SHORT_BREAK",
        status: "PAUSED",
        currentCycle: 3,
        remainingSeconds: 180,
        totalSeconds: 300,
        targetEndTime: null,
        activeTagId: "tag-custom-1",
        updatedAtMs: yesterdayEvening,
      };

      const projected = projectCachedTimerState(timer, 45, thisMorning);
      expect(projected.sessionType).toBe("WORK");
      expect(projected.status).toBe("IDLE");
      expect(projected.currentCycle).toBe(1);
      expect(projected.remainingSeconds).toBe(2700);
      expect(projected.totalSeconds).toBe(2700);
      expect(projected.targetEndTime).toBeNull();
      expect(projected.updatedAtMs).toBe(0);
      expect(storageMap.has(LAST_DAY_RESET_STORAGE_KEY)).toBe(false);
    });

    it("preserves all-nighter PAUSED timer when inactive < INACTIVITY_THRESHOLD_MS across 04:00 boundary", () => {
      const beforeCutoff = new Date(2026, 10, 28, 3, 45, 0).getTime();
      const afterCutoff = beforeCutoff + INACTIVITY_THRESHOLD_MS - 10 * 60 * 1000; // 50m later (04:35)

      const timer: CloudTimerSnapshot = {
        sessionType: "WORK",
        status: "PAUSED",
        currentCycle: 2,
        remainingSeconds: 900,
        totalSeconds: 1500,
        targetEndTime: null,
        activeTagId: "tag-custom-1",
        updatedAtMs: beforeCutoff,
      };

      const projected = projectCachedTimerState(timer, 25, afterCutoff);
      expect(projected.sessionType).toBe("WORK");
      expect(projected.status).toBe("PAUSED");
      expect(projected.currentCycle).toBe(2);
      expect(projected.remainingSeconds).toBe(900);
      expect(projected.updatedAtMs).toBe(0);
    });

    it("does not re-reset when lastResetDayKey already matches today's logical day", () => {
      const nowMs = new Date(2026, 10, 28, 9, 0, 0).getTime();
      const yesterdayMs = new Date(2026, 10, 27, 23, 0, 0).getTime();
      const timer: CloudTimerSnapshot = {
        sessionType: "WORK",
        status: "PAUSED",
        currentCycle: 2,
        remainingSeconds: 1200,
        totalSeconds: 1500,
        targetEndTime: null,
        activeTagId: "tag-custom-1",
        updatedAtMs: yesterdayMs,
        lastResetDayKey: getLogicalDayKey(nowMs),
      };

      const projected = projectCachedTimerState(timer, 25, nowMs);
      expect(projected.status).toBe("PAUSED");
      expect(projected.currentCycle).toBe(2);
      expect(projected.remainingSeconds).toBe(1200);
    });

    it("expires a PAUSED timer older than 24 hours to IDLE when lastResetDayKey matches today", () => {
      const nowMs = new Date(2026, 10, 28, 12, 0, 0).getTime();
      const timer: CloudTimerSnapshot = {
        sessionType: "WORK",
        status: "PAUSED",
        currentCycle: 2,
        remainingSeconds: 900,
        totalSeconds: 1500,
        targetEndTime: null,
        activeTagId: null,
        updatedAtMs: nowMs - 25 * 60 * 60 * 1000,
        lastResetDayKey: getLogicalDayKey(nowMs),
      };

      const projected = projectCachedTimerState(timer, 25, nowMs);
      expect(projected.status).toBe("IDLE");
      expect(projected.remainingSeconds).toBe(1500);
      expect(projected.totalSeconds).toBe(1500);
      expect(projected.updatedAtMs).toBe(0);
    });

    it("falls back to IDLE when a RUNNING timer has null targetEndTime", () => {
      const nowMs = new Date(2026, 10, 28, 12, 0, 0).getTime();
      const timer: CloudTimerSnapshot = {
        sessionType: "WORK",
        status: "RUNNING",
        currentCycle: 1,
        remainingSeconds: 1200,
        totalSeconds: 1500,
        targetEndTime: null,
        activeTagId: null,
        updatedAtMs: nowMs - 10_000,
      };

      const projected = projectCachedTimerState(timer, 25, nowMs);
      expect(projected.status).toBe("IDLE");
      expect(projected.remainingSeconds).toBe(1200);
      expect(projected.targetEndTime).toBeNull();
      expect(projected.updatedAtMs).toBe(0);
    });

    it("falls back to default work duration on NaN, Infinity, 0, or negative workDurationMinutes", () => {
      const yesterdayEvening = new Date(2026, 10, 27, 21, 0, 0).getTime();
      const thisMorning = new Date(2026, 10, 28, 8, 30, 0).getTime();
      const expectedDefaultSec = DEFAULT_SETTINGS.workDurationMinutes * 60;

      const yesterdayPaused: CloudTimerSnapshot = {
        sessionType: "SHORT_BREAK",
        status: "PAUSED",
        currentCycle: 3,
        remainingSeconds: 180,
        totalSeconds: 300,
        targetEndTime: null,
        activeTagId: "tag-custom-1",
        updatedAtMs: yesterdayEvening,
      };

      for (const badMinutes of [NaN, Infinity, -Infinity, 0, -25]) {
        const projected = projectCachedTimerState(yesterdayPaused, badMinutes, thisMorning);
        expect(projected.status).toBe("IDLE");
        expect(projected.totalSeconds).toBe(expectedDefaultSec);
        expect(projected.remainingSeconds).toBe(expectedDefaultSec);
        expect(Number.isFinite(projected.totalSeconds)).toBe(true);
        expect(Number.isFinite(projected.remainingSeconds)).toBe(true);
      }
    });

    it("guards NaN remainingSeconds on PAUSED timers by falling back to safeTotal", () => {
      const nowMs = new Date(2026, 10, 28, 12, 0, 0).getTime();
      const pausedWithNaN: CloudTimerSnapshot = {
        sessionType: "WORK",
        status: "PAUSED",
        currentCycle: 2,
        remainingSeconds: NaN,
        totalSeconds: 1500,
        targetEndTime: null,
        activeTagId: "tag-custom-1",
        updatedAtMs: nowMs - 60_000,
      };

      const projected = projectCachedTimerState(pausedWithNaN, 25, nowMs);
      expect(projected.status).toBe("PAUSED");
      expect(projected.remainingSeconds).toBe(1500);
      expect(projected.totalSeconds).toBe(1500);
    });

    it("clamps sub-0.5 totalSeconds to at least 1 in both readCloudSnapshot and projectCachedTimerState", () => {
      const nowMs = new Date(2026, 10, 28, 12, 0, 0).getTime();
      storageMap.set(
        CLOUD_SNAPSHOT_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          userId: "user-A",
          savedAtMs: nowMs,
          tags: [
            {
              id: "t1",
              name: "Focus",
              color: "#112233",
              isArchived: "false",
            },
          ],
          timer: {
            sessionType: "WORK",
            status: "IDLE",
            currentCycle: 1,
            remainingSeconds: 0.4,
            totalSeconds: 0.4,
            targetEndTime: null,
            activeTagId: null,
            updatedAtMs: nowMs,
          },
        })
      );

      const snap = readCloudSnapshot("user-A");
      expect(snap).not.toBeNull();
      expect(snap?.tags?.[0].isArchived).toBe(false);
      expect(snap?.timer?.totalSeconds).toBeGreaterThanOrEqual(1);

      const projected = projectCachedTimerState(
        {
          sessionType: "WORK",
          status: "IDLE",
          currentCycle: 1,
          remainingSeconds: 0.4,
          totalSeconds: 0.4,
          targetEndTime: null,
          activeTagId: null,
          updatedAtMs: nowMs,
        },
        25,
        nowMs
      );
      expect(projected.totalSeconds).toBeGreaterThanOrEqual(1);
    });

    it("falls back to safeTotal when IDLE timer has sub-0.5 remainingSeconds", () => {
      const nowMs = new Date(2026, 10, 28, 12, 0, 0).getTime();
      const projected = projectCachedTimerState(
        {
          sessionType: "WORK",
          status: "IDLE",
          currentCycle: 1,
          remainingSeconds: 0.4,
          totalSeconds: 1500,
          targetEndTime: null,
          activeTagId: "tag-custom-1",
          updatedAtMs: nowMs,
        },
        25,
        nowMs
      );

      expect(projected.status).toBe("IDLE");
      expect(projected.totalSeconds).toBe(1500);
      expect(projected.remainingSeconds).toBe(1500);
    });
  });

  describe("account-switch snapshot guard invariant", () => {
    it("clears User A snapshot when switching to User B, but preserves User B snapshot if already persisted", () => {
      patchCloudSnapshot("user-A", {
        activeTagId: "tag-A",
      });

      // Stale User A snapshot present: readCloudSnapshot('user-B') returns null -> safe to clear
      expect(readCloudSnapshot("user-B")).toBeNull();
      if (!readCloudSnapshot("user-B")) {
        clearCloudSnapshot();
      }
      expect(readCloudSnapshot("user-A")).toBeNull();
      expect(storageMap.has(CLOUD_SNAPSHOT_STORAGE_KEY)).toBe(false);

      // User B's snapshot already written in an earlier commit: readCloudSnapshot('user-B') is non-null -> preserved
      patchCloudSnapshot("user-B", {
        activeTagId: "tag-B",
      });
      expect(readCloudSnapshot("user-B")).not.toBeNull();
      if (!readCloudSnapshot("user-B")) {
        clearCloudSnapshot();
      }
      expect(readCloudSnapshot("user-B")?.activeTagId).toBe("tag-B");
    });
  });
});
