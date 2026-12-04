import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/types/settings';
import { SessionType, TimerStatus, RemoteTimerState } from '../src/types/timer';
import {
  renderHook,
  harnessUseState,
  harnessUseRef,
  harnessUseMemo,
  harnessUseCallback,
  harnessUseEffect,
} from './helpers/reactHookHarness';

const mockUseConvexTimer = vi.fn();

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    default: {
      ...actual,
      useState: harnessUseState,
      useRef: harnessUseRef,
      useMemo: harnessUseMemo,
      useCallback: harnessUseCallback,
      useEffect: harnessUseEffect,
    },
    useState: harnessUseState,
    useRef: harnessUseRef,
    useMemo: harnessUseMemo,
    useCallback: harnessUseCallback,
    useEffect: harnessUseEffect,
  };
});

vi.mock('../src/services/convex/useConvexTimer', () => ({
  useConvexTimer: (...args: unknown[]) => mockUseConvexTimer(...args),
}));

vi.mock('../src/services/screen/WakeLockService', () => ({
  wakeLockService: {
    acquire: vi.fn().mockResolvedValue(undefined),
    release: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../src/context/services', () => ({
  telemetryTracker: {
    onSessionStarted: vi.fn().mockResolvedValue(undefined),
    onSessionPaused: vi.fn().mockResolvedValue(undefined),
    onSessionResumed: vi.fn().mockResolvedValue(undefined),
    onSessionFinalized: vi.fn().mockResolvedValue(undefined),
    invalidateDraftCache: vi.fn(),
  },
}));

import { computeTimerProgressFraction } from '../src/components/timer/TimerDisplay';
import { useTimerActions } from '../src/context/timer/useTimerActions';
import { useTimerCloudSync, TimerSharedRefs, TimerSnapshot } from '../src/context/timer/useTimerCloudSync';
import { getDurationForType } from '../src/utils/timerTransitions';

function createMockRefs(overrides?: Partial<{
  sessionType: SessionType;
  status: TimerStatus;
  currentCycle: number;
  totalSeconds: number;
  remainingSeconds: number;
  targetEndTime: number | null;
  timerRunId: string | null;
  isAuthenticated: boolean;
  isConvexConnected: boolean;
}>): TimerSharedRefs {
  return {
    isAuthenticatedRef: { current: overrides?.isAuthenticated ?? true },
    isConvexConnectedRef: { current: overrides?.isConvexConnected ?? true },
    sessionTypeRef: { current: overrides?.sessionType ?? 'WORK' },
    statusRef: { current: overrides?.status ?? 'IDLE' },
    currentCycleRef: { current: overrides?.currentCycle ?? 1 },
    totalSecondsRef: { current: overrides?.totalSeconds ?? 1500 },
    remainingSecondsRef: { current: overrides?.remainingSeconds ?? 1500 },
    targetEndTimeRef: { current: overrides?.targetEndTime ?? null },
    timerRunIdRef: { current: overrides?.timerRunId ?? null },
    localUpdatedAtRef: { current: 0 },
    lastLocalActionWallMsRef: { current: 0 },
    lastTickWallMsRef: { current: Date.now() },
    activeTagIdRef: { current: null },
    prevActiveTagIdRef: { current: null },
    serverClockOffsetMsRef: { current: 0 },
    locallyCompletedRunIdsRef: { current: new Set<string>() },
    settingsRef: { current: { ...DEFAULT_SETTINGS } },
    profileRef: { current: { dailyGoalMinutes: 120 } },
    handleCompleteRef: { current: () => {} },
  };
}

describe('Issue #29 & #30 — Timer Display Fraction, Fresh-Start Total, and Cloud Sync Guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('document', {
      visibilityState: 'visible',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('computeTimerProgressFraction (Issue #29 & #30)', () => {
    it('uses server-aligned nowMs when RUNNING and clamps strictly to [0, 1]', () => {
      const targetEndTime = 1_700_000_300_000;
      // 150s left out of 300s -> exactly 0.5
      expect(
        computeTimerProgressFraction({
          status: 'RUNNING',
          remainingSeconds: 150,
          totalSeconds: 300,
          targetEndTime,
          nowMs: targetEndTime - 150_000,
        })
      ).toBeCloseTo(0.5, 6);

      // Clock behind target by more than totalSeconds -> clamped to 1
      expect(
        computeTimerProgressFraction({
          status: 'RUNNING',
          remainingSeconds: 300,
          totalSeconds: 300,
          targetEndTime,
          nowMs: targetEndTime - 400_000,
        })
      ).toBe(1);

      // 1s remaining on a 180-minute session stays strictly positive (> 0)
      expect(
        computeTimerProgressFraction({
          status: 'RUNNING',
          remainingSeconds: 1,
          totalSeconds: 180 * 60,
          targetEndTime,
          nowMs: targetEndTime - 1000,
        })
      ).toBeGreaterThan(0);

      // Past completion (00:00) -> exactly 0
      expect(
        computeTimerProgressFraction({
          status: 'RUNNING',
          remainingSeconds: 0,
          totalSeconds: 300,
          targetEndTime,
          nowMs: targetEndTime + 500,
        })
      ).toBe(0);
    });

    it('computes ratio from remainingSeconds/totalSeconds when IDLE or PAUSED and handles invalid totals', () => {
      expect(
        computeTimerProgressFraction({
          status: 'PAUSED',
          remainingSeconds: 150,
          totalSeconds: 300,
          targetEndTime: null,
          nowMs: Date.now(),
        })
      ).toBeCloseTo(0.5, 6);

      expect(
        computeTimerProgressFraction({
          status: 'IDLE',
          remainingSeconds: 300,
          totalSeconds: 0,
          targetEndTime: null,
          nowMs: Date.now(),
        })
      ).toBe(0);
    });
  });

  describe('useTimerActions start() & handleComplete() (Issue #29 & #30)', () => {
    it('resets stale 25m totalSeconds to configured 5m break duration on fresh SHORT_BREAK start', () => {
      const refs = createMockRefs({
        sessionType: 'SHORT_BREAK',
        status: 'IDLE',
        totalSeconds: 1500, // Stale WORK total
        remainingSeconds: 300,
      });
      const committed: TimerSnapshot[] = [];
      const published: RemoteTimerState[] = [];

      const { result } = renderHook(
        () =>
          useTimerActions({
            refs,
            isOnlineAndConnected: () => true,
            getServerAlignedNowMs: () => 1_700_000_000_000,
            commitTimerSnapshot: (snap) => committed.push(snap),
            setRemainingSeconds: vi.fn(),
            getDurationForType: (t) => getDurationForType(t, DEFAULT_SETTINGS),
            sound: { prepareForPlayback: vi.fn() } as any,
            dispatchCompletionAlert: vi.fn(),
            triggerCompletionConfetti: vi.fn(),
            recordSession: vi.fn().mockResolvedValue(undefined),
            publishLocalTimerState: (payload) => published.push(payload),
          }),
        {}
      );

      result.start();

      expect(committed).toHaveLength(1);
      expect(committed[0].totalSeconds).toBe(300);
      expect(committed[0].remainingSeconds).toBe(300);

      expect(published).toHaveLength(1);
      expect(published[0].sessionType).toBe('SHORT_BREAK');
      expect(published[0].totalSeconds).toBe(300);
      expect(published[0].remainingSeconds).toBe(300);
    });

    it('preserves original totalSeconds when resuming a PAUSED timer', () => {
      const refs = createMockRefs({
        sessionType: 'WORK',
        status: 'PAUSED',
        totalSeconds: 1500,
        remainingSeconds: 600,
        timerRunId: 'run-paused-1',
      });
      const committed: TimerSnapshot[] = [];
      const published: RemoteTimerState[] = [];

      const { result } = renderHook(
        () =>
          useTimerActions({
            refs,
            isOnlineAndConnected: () => true,
            getServerAlignedNowMs: () => 1_700_000_000_000,
            commitTimerSnapshot: (snap) => committed.push(snap),
            setRemainingSeconds: vi.fn(),
            getDurationForType: (t) => getDurationForType(t, DEFAULT_SETTINGS),
            sound: { prepareForPlayback: vi.fn() } as any,
            dispatchCompletionAlert: vi.fn(),
            triggerCompletionConfetti: vi.fn(),
            recordSession: vi.fn().mockResolvedValue(undefined),
            publishLocalTimerState: (payload) => published.push(payload),
          }),
        {}
      );

      result.start();

      expect(committed[0].totalSeconds).toBe(1500);
      expect(committed[0].remainingSeconds).toBe(600);
      expect(published[0].totalSeconds).toBe(1500);
      expect(published[0].remainingSeconds).toBe(600);
    });

    it('records completed timerRunId in locallyCompletedRunIdsRef on offline completion', () => {
      const refs = createMockRefs({
        sessionType: 'WORK',
        status: 'RUNNING',
        totalSeconds: 1500,
        remainingSeconds: 0,
        targetEndTime: 1_700_000_000_000,
        timerRunId: 'run-offline-1',
        isConvexConnected: false,
      });

      const { result } = renderHook(
        () =>
          useTimerActions({
            refs,
            isOnlineAndConnected: () => false,
            getServerAlignedNowMs: () => 1_700_000_003_000,
            commitTimerSnapshot: vi.fn(),
            setRemainingSeconds: vi.fn(),
            getDurationForType: (t) => getDurationForType(t, DEFAULT_SETTINGS),
            sound: { prepareForPlayback: vi.fn() } as any,
            dispatchCompletionAlert: vi.fn(),
            triggerCompletionConfetti: vi.fn(),
            recordSession: vi.fn().mockResolvedValue(undefined),
            publishLocalTimerState: vi.fn(),
          }),
        {}
      );

      result.handleComplete(false);
      expect(refs.locallyCompletedRunIdsRef.current.has('run-offline-1')).toBe(true);
    });
  });

  describe('useTimerCloudSync reconnect & clock sync guards (Issue #29 & #30)', () => {
    it('ignores an expired RUNNING remote snapshot for a locally completed run instead of snapping back to 00:00', () => {
      const now = Date.now();
      const refs = createMockRefs({
        sessionType: 'SHORT_BREAK',
        status: 'IDLE',
        totalSeconds: 300,
        remainingSeconds: 300,
      });
      refs.locallyCompletedRunIdsRef.current.add('run-done-locally');

      const syncClock = vi.fn().mockResolvedValue({ serverNowMs: now });
      mockUseConvexTimer.mockReturnValue({
        isConvexConfigured: true,
        remoteTimer: null,
        mutations: {
          startTimer: vi.fn(),
          pauseTimer: vi.fn(),
          resetTimer: vi.fn(),
          updateTag: vi.fn(),
          acknowledgeActive: vi.fn(),
          syncClock,
        },
      });

      const committed: TimerSnapshot[] = [];
      const { result } = renderHook(
        () =>
          useTimerCloudSync({
            isAuthenticated: true,
            isConvexConnected: true,
            refs,
            getServerAlignedNowMs: () => now,
            commitTimerSnapshot: (snap) => committed.push(snap),
            getDurationForType: (t) => getDurationForType(t, DEFAULT_SETTINGS),
            dispatchCompletionAlert: vi.fn(),
          }),
        {}
      );

      const prevUpdatedAt = refs.localUpdatedAtRef.current;
      // Reconnecting server briefly still reports the expired WORK run as RUNNING
      result.applyRemoteState({
        sessionType: 'WORK',
        status: 'RUNNING',
        remainingSeconds: 0,
        totalSeconds: 1500,
        targetEndTime: now - 2000,
        currentCycle: 1,
        activeTagId: null,
        timerRunId: 'run-done-locally',
        updatedAtMs: now - 500,
      });
      expect(committed).toHaveLength(0);
      expect(refs.localUpdatedAtRef.current).toBe(prevUpdatedAt);

      // Once server finishes onTimerCompleted and sends SHORT_BREAK IDLE, it applies and cleans up
      result.applyRemoteState({
        sessionType: 'SHORT_BREAK',
        status: 'IDLE',
        remainingSeconds: 300,
        totalSeconds: 300,
        targetEndTime: null,
        currentCycle: 1,
        activeTagId: null,
        timerRunId: null,
        lastCompletedTimerRunId: 'run-done-locally',
        updatedAtMs: now,
      });
      expect(committed).toHaveLength(1);
      expect(committed[0].sessionType).toBe('SHORT_BREAK');
      expect(committed[0].totalSeconds).toBe(300);
      expect(refs.locallyCompletedRunIdsRef.current.has('run-done-locally')).toBe(false);
    });

    it('syncs server clock once when viewing a RUNNING remote timer without a clock sample', async () => {
      const now = Date.now();
      const refs = createMockRefs();
      const syncClock = vi.fn().mockResolvedValue({ serverNowMs: now + 1500 });

      mockUseConvexTimer.mockReturnValue({
        isConvexConfigured: true,
        remoteTimer: {
          sessionType: 'SHORT_BREAK',
          status: 'RUNNING',
          remainingSeconds: 300,
          totalSeconds: 300,
          targetEndTime: now + 300_000,
          currentCycle: 1,
          activeTagId: null,
          timerRunId: 'remote-break-1',
          lastCompletedTimerRunId: null,
          serverAutoStartStreak: 0,
          lastResetDayKey: null,
          updatedAtMs: now - 1000,
        },
        mutations: {
          startTimer: vi.fn(),
          pauseTimer: vi.fn(),
          resetTimer: vi.fn(),
          updateTag: vi.fn(),
          acknowledgeActive: vi.fn(),
          syncClock,
        },
      });

      const committed: TimerSnapshot[] = [];
      renderHook(
        () =>
          useTimerCloudSync({
            isAuthenticated: true,
            isConvexConnected: true,
            refs,
            getServerAlignedNowMs: () => now + refs.serverClockOffsetMsRef.current,
            commitTimerSnapshot: (snap) => committed.push(snap),
            getDurationForType: (t) => getDurationForType(t, DEFAULT_SETTINGS),
            dispatchCompletionAlert: vi.fn(),
          }),
        {}
      );

      await Promise.resolve();
      await Promise.resolve();

      expect(syncClock).toHaveBeenCalledTimes(1);
      expect(refs.serverClockOffsetMsRef.current).toBeGreaterThanOrEqual(1400);
      expect(refs.serverClockOffsetMsRef.current).toBeLessThanOrEqual(1600);
      expect(committed[0].totalSeconds).toBe(300);
    });
  });
});
