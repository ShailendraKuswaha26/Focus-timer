import { DEFAULT_SETTINGS, UserSettings } from '../../types/settings';
import { Tag } from '../../types/tag';
import { SessionType, TimerStatus } from '../../types/timer';
import { UserProfile } from '../../types/user';
import { sanitizeHexColor } from '../../utils/colors';
import { getLogicalDayKey, INACTIVITY_THRESHOLD_MS } from '../../utils/newDayCheck';
import { DEVICE_ID, SavedTimerState } from '../../context/timer/timerPersistence';
import { sanitizeProfile, sanitizeSettings } from './guestRepositories';

export const CLOUD_SNAPSHOT_STORAGE_KEY = 'pomodor_cloud_snapshot_v1';

const EPOCH_ISO = '1970-01-01T00:00:00.000Z';
const MAX_TAG_NAME_LENGTH = 50;
const MAX_TAGS_LIMIT = 100;
const STALE_RUNNING_EXPIRATION_MS = 900_000; // 15 minutes
const PAUSED_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const VALID_SESSION_TYPES: ReadonlySet<SessionType> = new Set([
  'WORK',
  'SHORT_BREAK',
  'LONG_BREAK',
]);
const VALID_TIMER_STATUSES: ReadonlySet<TimerStatus> = new Set([
  'IDLE',
  'RUNNING',
  'PAUSED',
  'COMPLETED',
]);

export interface CloudTimerSnapshot {
  sessionType: SessionType;
  status: TimerStatus;
  currentCycle: number;
  remainingSeconds: number;
  totalSeconds: number;
  targetEndTime: number | null;
  activeTagId: string | null;
  updatedAtMs: number;
  lastResetDayKey?: string | null;
}

export interface CloudSnapshotV1 {
  version: 1;
  userId: string;
  savedAtMs: number;
  profile?: UserProfile;
  settings?: Omit<UserSettings, 'notificationsEnabled'>;
  tags?: Tag[];
  activeTagId?: string | null;
  timer?: CloudTimerSnapshot;
}

export type CloudSnapshotPatch = Partial<
  Omit<CloudSnapshotV1, 'version' | 'userId' | 'savedAtMs'>
>;

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function toCloudSnapshotSettings(
  raw: Partial<UserSettings> | null | undefined
): Omit<UserSettings, 'notificationsEnabled'> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const sanitized = sanitizeSettings(raw);
  return {
    workDurationMinutes: sanitized.workDurationMinutes,
    shortBreakDurationMinutes: sanitized.shortBreakDurationMinutes,
    longBreakDurationMinutes: sanitized.longBreakDurationMinutes,
    longBreakInterval: sanitized.longBreakInterval,
    autoStartBreaks: sanitized.autoStartBreaks,
    autoStartPomodoros: sanitized.autoStartPomodoros,
    soundVolume: sanitized.soundVolume,
    soundEnabled: sanitized.soundEnabled,
    keepAwake: sanitized.keepAwake,
  };
}

function sanitizeSnapshotTags(raw: unknown): Tag[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const result: Tag[] = [];
  for (const item of raw) {
    if (result.length >= MAX_TAGS_LIMIT) break;
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<Tag>;
    if (typeof candidate.id !== 'string' || !candidate.id.trim()) continue;
    const safeName =
      typeof candidate.name === 'string' && candidate.name.trim()
        ? candidate.name.trim().slice(0, MAX_TAG_NAME_LENGTH)
        : 'Tag';
    const createdAt =
      typeof candidate.createdAt === 'string' && candidate.createdAt.trim()
        ? candidate.createdAt
        : EPOCH_ISO;
    const updatedAt =
      typeof candidate.updatedAt === 'string' && candidate.updatedAt.trim()
        ? candidate.updatedAt
        : createdAt;
    result.push({
      id: candidate.id,
      name: safeName,
      color: sanitizeHexColor(candidate.color),
      isArchived: typeof candidate.isArchived === 'boolean' ? candidate.isArchived : false,
      createdAt,
      updatedAt,
    });
  }
  return result;
}

function sanitizeSnapshotTimer(raw: unknown): CloudTimerSnapshot | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Partial<CloudTimerSnapshot>;
  if (
    typeof candidate.sessionType !== 'string' ||
    !VALID_SESSION_TYPES.has(candidate.sessionType as SessionType)
  ) {
    return undefined;
  }
  if (
    typeof candidate.status !== 'string' ||
    !VALID_TIMER_STATUSES.has(candidate.status as TimerStatus)
  ) {
    return undefined;
  }
  if (
    typeof candidate.totalSeconds !== 'number' ||
    !Number.isFinite(candidate.totalSeconds) ||
    candidate.totalSeconds <= 0
  ) {
    return undefined;
  }
  if (
    typeof candidate.remainingSeconds !== 'number' ||
    !Number.isFinite(candidate.remainingSeconds) ||
    candidate.remainingSeconds < 0
  ) {
    return undefined;
  }
  if (
    typeof candidate.currentCycle !== 'number' ||
    !Number.isFinite(candidate.currentCycle) ||
    candidate.currentCycle < 1
  ) {
    return undefined;
  }
  if (
    typeof candidate.updatedAtMs !== 'number' ||
    !Number.isFinite(candidate.updatedAtMs) ||
    candidate.updatedAtMs < 0
  ) {
    return undefined;
  }
  const targetEndTime =
    candidate.targetEndTime === null || candidate.targetEndTime === undefined
      ? null
      : typeof candidate.targetEndTime === 'number' &&
          Number.isFinite(candidate.targetEndTime)
        ? candidate.targetEndTime
        : null;
  const activeTagId =
    typeof candidate.activeTagId === 'string' && candidate.activeTagId.trim()
      ? candidate.activeTagId
      : null;
  const lastResetDayKey =
    typeof candidate.lastResetDayKey === 'string'
      ? candidate.lastResetDayKey
      : candidate.lastResetDayKey === null
        ? null
        : undefined;

  const roundedTotalSeconds = Math.max(1, Math.round(candidate.totalSeconds));

  return {
    sessionType: candidate.sessionType as SessionType,
    status: candidate.status as TimerStatus,
    currentCycle: Math.round(candidate.currentCycle),
    remainingSeconds: Math.min(
      roundedTotalSeconds,
      Math.max(0, Math.round(candidate.remainingSeconds))
    ),
    totalSeconds: roundedTotalSeconds,
    targetEndTime,
    activeTagId,
    updatedAtMs: candidate.updatedAtMs,
    ...(lastResetDayKey !== undefined ? { lastResetDayKey } : {}),
  };
}

export function readCloudSnapshot(expectedUserId: string | null): CloudSnapshotV1 | null {
  if (!expectedUserId || typeof expectedUserId !== 'string') return null;
  const storage = getStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(CLOUD_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    const record = parsed as Record<string, unknown>;
    if (record.version !== 1) return null;
    if (typeof record.userId !== 'string' || record.userId !== expectedUserId) return null;
    if (typeof record.savedAtMs !== 'number' || !Number.isFinite(record.savedAtMs)) return null;

    const snapshot: CloudSnapshotV1 = {
      version: 1,
      userId: record.userId,
      savedAtMs: record.savedAtMs,
    };

    if (record.profile && typeof record.profile === 'object' && !Array.isArray(record.profile)) {
      snapshot.profile = sanitizeProfile(record.profile as Partial<UserProfile>);
    }

    if (
      record.settings &&
      typeof record.settings === 'object' &&
      !Array.isArray(record.settings)
    ) {
      const sanitizedSettings = toCloudSnapshotSettings(
        record.settings as Partial<UserSettings>
      );
      if (sanitizedSettings) {
        snapshot.settings = sanitizedSettings;
      }
    }

    if (Array.isArray(record.tags)) {
      const sanitizedTags = sanitizeSnapshotTags(record.tags);
      if (sanitizedTags) {
        snapshot.tags = sanitizedTags;
      }
    }

    if (record.activeTagId === null) {
      snapshot.activeTagId = null;
    } else if (typeof record.activeTagId === 'string' && record.activeTagId.trim()) {
      snapshot.activeTagId = record.activeTagId;
    }

    if (record.timer !== undefined) {
      const sanitizedTimer = sanitizeSnapshotTimer(record.timer);
      if (sanitizedTimer) {
        snapshot.timer = sanitizedTimer;
      }
    }

    return snapshot;
  } catch {
    return null;
  }
}

export function patchCloudSnapshot(userId: string, patch: CloudSnapshotPatch): void {
  if (!userId || typeof userId !== 'string') return;
  const storage = getStorage();
  if (!storage) return;

  try {
    const existing = readCloudSnapshot(userId);
    const next: CloudSnapshotV1 = existing
      ? { ...existing, savedAtMs: Date.now() }
      : { version: 1, userId, savedAtMs: Date.now() };

    if ('profile' in patch) {
      if (patch.profile === undefined) {
        delete next.profile;
      } else {
        next.profile = sanitizeProfile(patch.profile);
      }
    }

    if ('settings' in patch) {
      if (patch.settings === undefined) {
        delete next.settings;
      } else {
        const sanitized = toCloudSnapshotSettings(patch.settings);
        if (sanitized) {
          next.settings = sanitized;
        }
      }
    }

    if ('tags' in patch) {
      if (patch.tags === undefined) {
        delete next.tags;
      } else {
        const sanitized = sanitizeSnapshotTags(patch.tags);
        if (sanitized) {
          next.tags = sanitized;
        }
      }
    }

    if ('activeTagId' in patch) {
      if (patch.activeTagId === undefined) {
        delete next.activeTagId;
      } else {
        next.activeTagId =
          typeof patch.activeTagId === 'string' && patch.activeTagId.trim()
            ? patch.activeTagId
            : null;
      }
    }

    if ('timer' in patch) {
      if (patch.timer === undefined) {
        delete next.timer;
      } else {
        const sanitized = sanitizeSnapshotTimer(patch.timer);
        if (sanitized) {
          next.timer = sanitized;
        } else {
          delete next.timer;
        }
      }
    }

    storage.setItem(CLOUD_SNAPSHOT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or access errors silently
  }
}

export function clearCloudSnapshot(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(CLOUD_SNAPSHOT_STORAGE_KEY);
  } catch {
    // Ignore storage access errors silently
  }
}

export function projectCachedTimerState(
  timer: CloudTimerSnapshot,
  workDurationMinutes: number,
  nowMs: number = Date.now()
): SavedTimerState {
  const defaultSec =
    typeof workDurationMinutes === 'number' &&
    Number.isFinite(workDurationMinutes) &&
    workDurationMinutes > 0
      ? Math.max(1, Math.round(workDurationMinutes * 60))
      : DEFAULT_SETTINGS.workDurationMinutes * 60;
  const safeTotal =
    typeof timer.totalSeconds === 'number' &&
    Number.isFinite(timer.totalSeconds) &&
    timer.totalSeconds > 0
      ? Math.max(1, Math.round(timer.totalSeconds))
      : defaultSec;
  const safeCycle =
    typeof timer.currentCycle === 'number' &&
    Number.isFinite(timer.currentCycle) &&
    timer.currentCycle >= 1
      ? Math.round(timer.currentCycle)
      : 1;
  const activeTagId = timer.activeTagId ?? null;

  const base = {
    timerRunId: null,
    updatedAtMs: 0,
    activeTagId,
    deviceId: DEVICE_ID,
    lastActiveAtMs: nowMs,
    wasHidden: false,
  };

  if (
    timer.status === 'RUNNING' &&
    typeof timer.targetEndTime === 'number' &&
    Number.isFinite(timer.targetEndTime)
  ) {
    const diffMs = timer.targetEndTime - nowMs;
    const rawDiffSec = Math.max(0, Math.ceil(diffMs / 1000));
    const diffSec = Math.min(safeTotal, rawDiffSec);

    if (diffSec > 0) {
      return {
        ...base,
        sessionType: timer.sessionType,
        status: 'RUNNING',
        currentCycle: safeCycle,
        remainingSeconds: diffSec,
        totalSeconds: safeTotal,
        targetEndTime: timer.targetEndTime,
      };
    }

    if (diffMs < -STALE_RUNNING_EXPIRATION_MS) {
      const isFromPreviousDay =
        getLogicalDayKey(timer.targetEndTime) !== getLogicalDayKey(nowMs) &&
        nowMs - timer.targetEndTime >= INACTIVITY_THRESHOLD_MS;
      if (isFromPreviousDay) {
        return {
          ...base,
          sessionType: 'WORK',
          status: 'IDLE',
          currentCycle: 1,
          remainingSeconds: defaultSec,
          totalSeconds: defaultSec,
          targetEndTime: null,
        };
      }
      return {
        ...base,
        sessionType: timer.sessionType,
        status: 'IDLE',
        currentCycle: safeCycle,
        remainingSeconds: safeTotal,
        totalSeconds: safeTotal,
        targetEndTime: null,
      };
    }

    // Expired <= 15 minutes ago: clamp to 0 and defer completion until cloud reconciles
    return {
      ...base,
      sessionType: timer.sessionType,
      status: 'RUNNING',
      currentCycle: safeCycle,
      remainingSeconds: 0,
      totalSeconds: safeTotal,
      targetEndTime: timer.targetEndTime,
    };
  }

  // Non-running (IDLE, PAUSED, COMPLETED, or malformed RUNNING without targetEndTime)
  const hasValidUpdatedAt =
    typeof timer.updatedAtMs === 'number' &&
    Number.isFinite(timer.updatedAtMs) &&
    timer.updatedAtMs > 0;
  const currentDayKey = getLogicalDayKey(nowMs);
  const isFromPreviousDay =
    hasValidUpdatedAt &&
    timer.lastResetDayKey !== currentDayKey &&
    getLogicalDayKey(timer.updatedAtMs) !== currentDayKey &&
    nowMs - timer.updatedAtMs >= INACTIVITY_THRESHOLD_MS;

  if (isFromPreviousDay) {
    return {
      ...base,
      sessionType: 'WORK',
      status: 'IDLE',
      currentCycle: 1,
      remainingSeconds: defaultSec,
      totalSeconds: defaultSec,
      targetEndTime: null,
    };
  }

  if (timer.status === 'PAUSED') {
    if (hasValidUpdatedAt && nowMs - timer.updatedAtMs > PAUSED_TTL_MS) {
      return {
        ...base,
        sessionType: timer.sessionType,
        status: 'IDLE',
        currentCycle: safeCycle,
        remainingSeconds: safeTotal,
        totalSeconds: safeTotal,
        targetEndTime: null,
      };
    }
    const clampedRemaining =
      typeof timer.remainingSeconds === 'number' && Number.isFinite(timer.remainingSeconds)
        ? Math.min(safeTotal, Math.max(0, Math.round(timer.remainingSeconds)))
        : safeTotal;
    return {
      ...base,
      sessionType: timer.sessionType,
      status: 'PAUSED',
      currentCycle: safeCycle,
      remainingSeconds: clampedRemaining,
      totalSeconds: safeTotal,
      targetEndTime: null,
    };
  }

  const roundedRem =
    typeof timer.remainingSeconds === 'number' && Number.isFinite(timer.remainingSeconds)
      ? Math.round(timer.remainingSeconds)
      : 0;
  const rem = roundedRem > 0 ? Math.min(safeTotal, roundedRem) : safeTotal;

  return {
    ...base,
    sessionType: timer.sessionType,
    status: 'IDLE',
    currentCycle: safeCycle,
    remainingSeconds: rem,
    totalSeconds: safeTotal,
    targetEndTime: null,
  };
}
