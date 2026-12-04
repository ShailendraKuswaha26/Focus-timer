import React, { useCallback, useEffect, useRef } from 'react';
import { SessionType, TimerStatus, RemoteTimerState } from '../../types/timer';
import { UserSettings } from '../../types/settings';
import { wakeLockService } from '../../services/screen/WakeLockService';
import { useConvexTimer } from '../../services/convex/useConvexTimer';
import { getLogicalDayKey, setLastResetDayKey, INACTIVITY_THRESHOLD_MS } from '../../utils/newDayCheck';
import { telemetryTracker } from '../services';

export interface CompletedSessionFallback {
  tagId: string | null;
  sessionType: SessionType;
  durationSeconds: number;
  completedAt: string;
  timerRunId?: string | null;
}

export interface TimerSnapshot {
  sessionType?: SessionType;
  status: TimerStatus;
  currentCycle?: number;
  totalSeconds?: number;
  remainingSeconds: number;
  targetEndTime: number | null;
  timerRunId: string | null;
  activeTagId?: string | null;
}

export interface TimerSharedRefs {
  isAuthenticatedRef: React.MutableRefObject<boolean>;
  isConvexConnectedRef: React.MutableRefObject<boolean>;
  sessionTypeRef: React.MutableRefObject<SessionType>;
  statusRef: React.MutableRefObject<TimerStatus>;
  currentCycleRef: React.MutableRefObject<number>;
  totalSecondsRef: React.MutableRefObject<number>;
  remainingSecondsRef: React.MutableRefObject<number>;
  targetEndTimeRef: React.MutableRefObject<number | null>;
  timerRunIdRef: React.MutableRefObject<string | null>;
  localUpdatedAtRef: React.MutableRefObject<number>;
  lastLocalActionWallMsRef: React.MutableRefObject<number>;
  lastTickWallMsRef: React.MutableRefObject<number>;
  activeTagIdRef: React.MutableRefObject<string | null>;
  prevActiveTagIdRef: React.MutableRefObject<string | null>;
  serverClockOffsetMsRef: React.MutableRefObject<number>;
  locallyCompletedRunIdsRef: React.MutableRefObject<Set<string>>;
  settingsRef: React.MutableRefObject<UserSettings>;
  profileRef: React.MutableRefObject<{ dailyGoalMinutes: number }>;
  handleCompleteRef: React.MutableRefObject<(silent?: boolean) => void>;
}

export interface ResetTimerOptions {
  onlyIfNotRunning?: boolean;
  onlyIfIdle?: boolean;
  expectedTimerRunId?: string;
  expectedUpdatedAtMs?: number;
  lastResetDayKey?: string;
}

interface UseTimerCloudSyncParams {
  isAuthenticated: boolean;
  isAuthLoading?: boolean;
  isConvexConnected?: boolean;
  isCachePreviewRef?: React.MutableRefObject<boolean>;
  refs: TimerSharedRefs;
  getServerAlignedNowMs: () => number;
  commitTimerSnapshot: (snapshot: TimerSnapshot) => void;
  getDurationForType: (type: SessionType) => number;
  dispatchCompletionAlert: (completedSessionType: SessionType, runId?: string | null) => void;
  triggerCompletionConfetti?: () => void;
}

function toRemoteTimerState(raw: {
  sessionType: SessionType;
  status: TimerStatus;
  remainingSeconds: number;
  totalSeconds: number;
  targetEndTime?: number | null;
  currentCycle: number;
  activeTagId?: string | null;
  tagId?: string | null;
  timerRunId?: string | null;
  lastCompletedTimerRunId?: string | null;
  serverAutoStartStreak?: number;
  lastResetDayKey?: string | null;
  updatedAtMs: number;
  serverNowMs?: number;
}): RemoteTimerState {
  return {
    sessionType: raw.sessionType,
    status: raw.status,
    remainingSeconds: raw.remainingSeconds,
    totalSeconds: raw.totalSeconds,
    targetEndTime: raw.targetEndTime ?? null,
    currentCycle: raw.currentCycle,
    activeTagId: (raw.activeTagId !== undefined ? raw.activeTagId : raw.tagId) ?? null,
    timerRunId: raw.timerRunId ?? null,
    lastCompletedTimerRunId: raw.lastCompletedTimerRunId ?? null,
    serverAutoStartStreak: raw.serverAutoStartStreak,
    lastResetDayKey: raw.lastResetDayKey ?? null,
    updatedAtMs: raw.updatedAtMs,
    serverNowMs: raw.serverNowMs,
  };
}

interface PendingPublishEntry {
  seq: number;
  payload: RemoteTimerState;
  isUserAction: boolean;
  resetOptions?: ResetTimerOptions;
  dispatchActionWallMs: number;
  inFlight: boolean;
}

const PUBLISH_RETRY_DELAYS_MS = [1_000, 2_000, 4_000];

export const useTimerCloudSync = ({
  isAuthenticated,
  isAuthLoading = false,
  isConvexConnected = true,
  isCachePreviewRef,
  refs,
  getServerAlignedNowMs,
  commitTimerSnapshot,
  getDurationForType,
  dispatchCompletionAlert,
  triggerCompletionConfetti,
}: UseTimerCloudSyncParams) => {
  const { isConvexConfigured, remoteTimer, mutations: convexTimerMutations } =
    useConvexTimer(isAuthenticated);
  const convexTimerMutationsRef = useRef(convexTimerMutations);
  convexTimerMutationsRef.current = convexTimerMutations;

  const remoteTimerRef = useRef(remoteTimer);
  remoteTimerRef.current = remoteTimer;

  const hasResolvedRemoteTimer = Boolean(
    isConvexConfigured &&
      isAuthenticated &&
      remoteTimer !== undefined
  );
  const hasResolvedRemoteTimerRef = useRef<boolean>(false);
  hasResolvedRemoteTimerRef.current = hasResolvedRemoteTimer;

  const isInitialMountDoneRef = useRef<boolean>(false);
  const hasReconciledSignInRef = useRef<boolean>(false);
  const prevConnectedRef = useRef<boolean>(isConvexConnected);
  const finalizedStaleRunIdsRef = useRef<Set<string>>(new Set());
  const acknowledgedRunIdsRef = useRef<Set<string>>(new Set());
  const publishSeqRef = useRef<number>(0);
  const pendingPublishRef = useRef<PendingPublishEntry | null>(null);
  const publishRetryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const publishRetryCountRef = useRef<number>(0);
  const hasServerClockSampleRef = useRef<boolean>(false);
  const lastClockSyncWallMsRef = useRef<number>(0);
  const clockSyncInFlightRef = useRef<boolean>(false);
  const CLOCK_SYNC_TTL_MS = 15 * 60 * 1000;

  const clearPublishRetry = useCallback(() => {
    if (publishRetryTimeoutRef.current !== null) {
      clearTimeout(publishRetryTimeoutRef.current);
      publishRetryTimeoutRef.current = null;
    }
  }, []);

  const clearPendingPublish = useCallback(() => {
    pendingPublishRef.current = null;
    publishRetryCountRef.current = 0;
    clearPublishRetry();
  }, [clearPublishRetry]);

  useEffect(() => clearPublishRetry, [clearPublishRetry]);

  const isOnlineAndConnected = useCallback((): boolean => {
    return Boolean(
      isConvexConfigured &&
        refs.isAuthenticatedRef.current &&
        refs.isConvexConnectedRef.current
    );
  }, [isConvexConfigured, refs]);

  const recordServerClockSample = useCallback(
    (serverNowMs?: number, requestSentWallMs?: number) => {
      if (!refs.isAuthenticatedRef.current) return;
      if (typeof serverNowMs !== 'number' || !Number.isFinite(serverNowMs)) return;
      const nowWall = Date.now();
      const halfRtt =
        typeof requestSentWallMs === 'number' &&
        Number.isFinite(requestSentWallMs) &&
        nowWall >= requestSentWallMs &&
        nowWall - requestSentWallMs < 10_000
          ? Math.round((nowWall - requestSentWallMs) / 2)
          : 0;
      const rawOffset = serverNowMs + halfRtt - nowWall;
      if (Math.abs(rawOffset) > 12 * 60 * 60 * 1000) return;
      const prev = refs.serverClockOffsetMsRef.current;
      refs.serverClockOffsetMsRef.current =
        !hasServerClockSampleRef.current || Math.abs(rawOffset - prev) > 2000
          ? rawOffset
          : Math.round(prev * 0.7 + rawOffset * 0.3);
      hasServerClockSampleRef.current = true;
      lastClockSyncWallMsRef.current = nowWall;
    },
    [refs]
  );

  const syncClockIfNeeded = useCallback(() => {
    const isFresh =
      hasServerClockSampleRef.current &&
      Date.now() - lastClockSyncWallMsRef.current < CLOCK_SYNC_TTL_MS;
    if (
      isFresh ||
      clockSyncInFlightRef.current ||
      !isOnlineAndConnected() ||
      typeof convexTimerMutationsRef.current.syncClock !== 'function'
    ) {
      return;
    }
    clockSyncInFlightRef.current = true;
    const sentAt = Date.now();
    convexTimerMutationsRef.current
      .syncClock({})
      .then((res: any) => {
        if (res && typeof res === 'object') {
          recordServerClockSample(res.serverNowMs, sentAt);
        }
      })
      .catch(() => {})
      .finally(() => {
        clockSyncInFlightRef.current = false;
      });
  }, [isOnlineAndConnected, recordServerClockSample, CLOCK_SYNC_TTL_MS]);

  useEffect(() => {
    if (!isAuthenticated && !isAuthLoading) {
      refs.serverClockOffsetMsRef.current = 0;
      hasServerClockSampleRef.current = false;
      lastClockSyncWallMsRef.current = 0;
      clockSyncInFlightRef.current = false;
      hasReconciledSignInRef.current = false;
      acknowledgedRunIdsRef.current.clear();
      clearPendingPublish();
    }
  }, [isAuthenticated, isAuthLoading, refs, clearPendingPublish]);

  const applyRemoteStateRef = useRef<(remote: RemoteTimerState, forceApply?: boolean) => void>(
    () => {}
  );

  const reconcileMutationResponse = useCallback(
    (
      res: any,
      seq: number,
      isUserAction: boolean,
      dispatchActionWallMs: number,
      requestSentWallMs?: number
    ) => {
      if (!res || typeof res !== 'object') return;
      recordServerClockSample(res.serverNowMs, requestSentWallMs);
      const isLatestPublish = publishSeqRef.current === seq;
      const matchesLatestUserAction =
        isUserAction && refs.lastLocalActionWallMsRef.current === dispatchActionWallMs;
      if (
        res.applied === false &&
        typeof res.updatedAtMs === 'number' &&
        (isLatestPublish || matchesLatestUserAction)
      ) {
        refs.localUpdatedAtRef.current = res.updatedAtMs;
        applyRemoteStateRef.current(toRemoteTimerState(res), true);
      } else if (typeof res.updatedAtMs === 'number') {
        refs.localUpdatedAtRef.current = Math.max(refs.localUpdatedAtRef.current, res.updatedAtMs);
      }
    },
    [recordServerClockSample, refs]
  );

  const dispatchTimerMutationRef = useRef<(entry: PendingPublishEntry) => boolean>(() => false);

  const dispatchTimerMutation = useCallback(
    (entry: PendingPublishEntry): boolean => {
      if (!isOnlineAndConnected()) {
        return false;
      }

      const { seq, payload, isUserAction, resetOptions, dispatchActionWallMs } = entry;
      let mutationPromise: Promise<any> | null = null;
      if (payload.status === 'RUNNING') {
        const nowAligned = getServerAlignedNowMs();
        if (payload.targetEndTime !== null && payload.targetEndTime <= nowAligned) {
          if (pendingPublishRef.current?.seq === seq) {
            clearPendingPublish();
          }
          return false;
        }
        const computedRemaining =
          payload.targetEndTime !== null
            ? Math.max(
                1,
                Math.min(
                  Math.max(1, Math.round(payload.totalSeconds)),
                  Math.ceil((payload.targetEndTime - nowAligned) / 1000)
                )
              )
            : Math.max(1, Math.round(payload.remainingSeconds));
        mutationPromise = convexTimerMutationsRef.current.startTimer({
          sessionType: payload.sessionType,
          durationSeconds: Math.max(1, Math.round(payload.totalSeconds)),
          remainingSeconds: computedRemaining,
          totalSeconds: Math.max(1, Math.round(payload.totalSeconds)),
          currentCycle: Math.max(1, Math.round(payload.currentCycle)),
          tagId: payload.activeTagId || undefined,
          timerRunId: payload.timerRunId || `run-${Date.now()}`,
          clientActionAtMs: payload.updatedAtMs,
          clientTargetEndTimeMs: payload.targetEndTime ?? undefined,
        });
      } else if (payload.status === 'PAUSED') {
        mutationPromise = convexTimerMutationsRef.current.pauseTimer({
          remainingSeconds: Math.max(0, Math.round(payload.remainingSeconds)),
          tagId: payload.activeTagId || undefined,
          expectedTimerRunId: payload.timerRunId || undefined,
        });
      } else if (payload.status === 'IDLE') {
        mutationPromise = convexTimerMutationsRef.current.resetTimer({
          sessionType: payload.sessionType,
          durationSeconds: Math.max(1, Math.round(payload.totalSeconds)),
          currentCycle: Math.max(1, Math.round(payload.currentCycle)),
          tagId: payload.activeTagId || undefined,
          onlyIfNotRunning: resetOptions?.onlyIfNotRunning,
          onlyIfIdle: resetOptions?.onlyIfIdle,
          expectedTimerRunId: resetOptions?.expectedTimerRunId,
          expectedUpdatedAtMs: resetOptions?.expectedUpdatedAtMs,
          clientActionAtMs: payload.updatedAtMs,
          lastResetDayKey: resetOptions?.lastResetDayKey,
        });
      }

      if (!mutationPromise) {
        return false;
      }

      const requestSentWallMs = Date.now();
      entry.inFlight = true;
      mutationPromise
        .then((res) => {
          entry.inFlight = false;
          if (pendingPublishRef.current?.seq === seq) {
            clearPendingPublish();
          }
          reconcileMutationResponse(res, seq, isUserAction, dispatchActionWallMs, requestSentWallMs);
        })
        .catch((err) => {
          entry.inFlight = false;
          console.warn(err);
          const currentPending = pendingPublishRef.current;
          if (!currentPending || currentPending.seq !== seq) {
            return;
          }
          if (!isOnlineAndConnected()) {
            // Keep pendingPublishRef intact so reconnect will flush it
            return;
          }
          if (publishRetryCountRef.current < PUBLISH_RETRY_DELAYS_MS.length) {
            const delayMs = PUBLISH_RETRY_DELAYS_MS[publishRetryCountRef.current];
            publishRetryCountRef.current += 1;
            clearPublishRetry();
            publishRetryTimeoutRef.current = setTimeout(() => {
              publishRetryTimeoutRef.current = null;
              const latestPending = pendingPublishRef.current;
              if (latestPending && latestPending.seq === seq && !latestPending.inFlight) {
                dispatchTimerMutationRef.current(latestPending);
              }
            }, delayMs);
          } else {
            // Exhausted online retries — clear so stale entry cannot replay indefinitely
            clearPendingPublish();
          }
        });

      return true;
    },
    [
      isOnlineAndConnected,
      getServerAlignedNowMs,
      clearPendingPublish,
      clearPublishRetry,
      reconcileMutationResponse,
    ]
  );
  dispatchTimerMutationRef.current = dispatchTimerMutation;

  const publishLocalTimerState = useCallback(
    (payload: RemoteTimerState, isUserAction = false, resetOptions?: ResetTimerOptions) => {
      refs.localUpdatedAtRef.current = Math.max(refs.localUpdatedAtRef.current, payload.updatedAtMs);
      if (isUserAction) {
        refs.lastLocalActionWallMsRef.current = Date.now();
      }
      const seq = ++publishSeqRef.current;
      const dispatchActionWallMs = refs.lastLocalActionWallMsRef.current;
      const entry: PendingPublishEntry = {
        seq,
        payload,
        isUserAction,
        resetOptions,
        dispatchActionWallMs,
        inFlight: false,
      };

      if (isUserAction || payload.status === 'RUNNING' || Boolean(resetOptions?.lastResetDayKey)) {
        pendingPublishRef.current = entry;
        publishRetryCountRef.current = 0;
        clearPublishRetry();
      } else if (payload.status === 'IDLE') {
        // Non-user IDLE reset supersedes any older queued PAUSED/RUNNING action
        clearPendingPublish();
      }

      if (!isOnlineAndConnected()) {
        return;
      }

      dispatchTimerMutation(entry);
    },
    [isOnlineAndConnected, refs, clearPublishRetry, clearPendingPublish, dispatchTimerMutation]
  );

  const publishTagUpdate = useCallback(
    (nextTagId: string | null) => {
      const nowAligned = getServerAlignedNowMs();
      refs.localUpdatedAtRef.current = Math.max(refs.localUpdatedAtRef.current, nowAligned);
      refs.lastLocalActionWallMsRef.current = Date.now();

      if (!isOnlineAndConnected()) {
        return;
      }

      const currentStatus = refs.statusRef.current;
      if (currentStatus !== 'COMPLETED') {
        const requestSentWallMs = Date.now();
        convexTimerMutationsRef.current
          .updateTag({
            tagId: nextTagId || undefined,
            expectedStatus: currentStatus,
            expectedTimerRunId:
              currentStatus === 'RUNNING' || currentStatus === 'PAUSED'
                ? refs.timerRunIdRef.current || undefined
                : undefined,
          })
          .then((res: any) => {
            if (res && typeof res === 'object') {
              recordServerClockSample(res.serverNowMs, requestSentWallMs);
              if (typeof res.updatedAtMs === 'number') {
                refs.localUpdatedAtRef.current = Math.max(
                  refs.localUpdatedAtRef.current,
                  res.updatedAtMs
                );
              }
            }
          })
          .catch(console.warn);
      }
    },
    [isOnlineAndConnected, getServerAlignedNowMs, refs, recordServerClockSample]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      isInitialMountDoneRef.current = true;
    }, 600);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handlePageHide = () => wakeLockService.release();
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, []);

  const applyRemoteState = useCallback(
    (remote: RemoteTimerState, forceApply = false) => {
      const wallNowMs = Date.now();
      const nowMs = getServerAlignedNowMs();
      const MAX_FUTURE_DRIFT_MS = 10 * 60_000;
      const MAX_PAST_AGE_MS = 7 * 24 * 60 * 60 * 1000;

      if (
        typeof remote.updatedAtMs !== 'number' ||
        !Number.isFinite(remote.updatedAtMs) ||
        remote.updatedAtMs > nowMs + MAX_FUTURE_DRIFT_MS ||
        remote.updatedAtMs < nowMs - MAX_PAST_AGE_MS
      ) {
        console.warn('[Sync] Rejected remote timer state with abnormal timestamp:', remote.updatedAtMs);
        return;
      }

      if (
        remote.lastCompletedTimerRunId &&
        refs.locallyCompletedRunIdsRef.current.has(remote.lastCompletedTimerRunId)
      ) {
        refs.locallyCompletedRunIdsRef.current.delete(remote.lastCompletedTimerRunId);
      }

      if (
        remote.status === 'RUNNING' &&
        remote.targetEndTime &&
        remote.timerRunId &&
        refs.locallyCompletedRunIdsRef.current.has(remote.timerRunId)
      ) {
        const expiredDiffMs = remote.targetEndTime - nowMs;
        if (expiredDiffMs <= 5_000 && expiredDiffMs >= -900_000) {
          return;
        }
      }

      const isServerCompletionOfCurrentRun = Boolean(
        refs.timerRunIdRef.current &&
          remote.lastCompletedTimerRunId === refs.timerRunIdRef.current
      );

      if (forceApply || isServerCompletionOfCurrentRun) {
        refs.lastLocalActionWallMsRef.current = 0;
      } else if (
        wallNowMs - refs.lastLocalActionWallMsRef.current < 1500 &&
        remote.updatedAtMs <= refs.localUpdatedAtRef.current
      ) {
        return;
      }

      const now = getServerAlignedNowMs();
      const STALE_ALERT_CUTOFF_MS = 60_000;
      const targetNearOrJustPassed =
        refs.targetEndTimeRef.current !== null &&
        refs.targetEndTimeRef.current - now <= 15_000 &&
        now - refs.targetEndTimeRef.current <= STALE_ALERT_CUTOFF_MS;
      const remoteUpdatedRecently = Math.abs(now - remote.updatedAtMs) <= STALE_ALERT_CUTOFF_MS;
      const remoteCompletedRecently = remote.status === 'COMPLETED' && remoteUpdatedRecently;
      const runAdvanced = refs.timerRunIdRef.current
        ? remote.lastCompletedTimerRunId === refs.timerRunIdRef.current
        : remote.sessionType !== refs.sessionTypeRef.current;
      const remoteCompletedToIdle =
        remote.status === 'IDLE' && runAdvanced && targetNearOrJustPassed && remoteUpdatedRecently;
      const remoteAutoStartedNextInterval =
        remote.status === 'RUNNING' &&
        Boolean(remote.timerRunId) &&
        remote.timerRunId !== refs.timerRunIdRef.current &&
        runAdvanced &&
        targetNearOrJustPassed &&
        remoteUpdatedRecently;

      const prevRunId = refs.timerRunIdRef.current;
      const prevSessionType = refs.sessionTypeRef.current;

      if (
        refs.statusRef.current === 'RUNNING' &&
        (remoteCompletedRecently || remoteCompletedToIdle || remoteAutoStartedNextInterval)
      ) {
        const completedRunId = remoteAutoStartedNextInterval
          ? prevRunId || `${prevSessionType.toLowerCase()}-${now}`
          : prevRunId || remote.timerRunId || `${prevSessionType.toLowerCase()}-${now}`;
        dispatchCompletionAlert(prevSessionType, completedRunId);
        if (
          triggerCompletionConfetti &&
          (typeof document === 'undefined' || document.visibilityState === 'visible')
        ) {
          triggerCompletionConfetti();
        }
        if (prevRunId) {
          void telemetryTracker.onSessionFinalized({
            attemptId: prevRunId,
            outcome: 'completed',
            sessionType: prevSessionType,
            plannedDurationSeconds: refs.totalSecondsRef.current,
            remainingSecondsAtEnd: 0,
            cycleIndex: refs.currentCycleRef.current,
            tagId: refs.activeTagIdRef.current,
            settings: refs.settingsRef.current,
            dailyGoalMinutes: refs.profileRef.current.dailyGoalMinutes ?? 120,
            wasStarted: true,
            targetEndTimeMs: refs.targetEndTimeRef.current,
          });
        }
      } else if (
        prevRunId &&
        (remote.status === 'IDLE' ||
          remote.status !== refs.statusRef.current ||
          (remote.timerRunId && remote.timerRunId !== prevRunId))
      ) {
        telemetryTracker.invalidateDraftCache();
      }

      refs.localUpdatedAtRef.current = forceApply
        ? remote.updatedAtMs
        : Math.max(refs.localUpdatedAtRef.current, remote.updatedAtMs);

      const resetStaleRemoteTimer = (
        isFromPreviousDay: boolean,
        remainingSecondsAtEnd: number,
        targetEndTimeMs: number | null,
        viaPublishLocal: boolean
      ) => {
        const resolvedSessionType: SessionType = isFromPreviousDay ? 'WORK' : remote.sessionType;
        const resolvedCycle = isFromPreviousDay ? 1 : (remote.currentCycle || 1);
        const dur = getDurationForType(resolvedSessionType);
        const staleRunId = remote.timerRunId || null;

        if (staleRunId && !finalizedStaleRunIdsRef.current.has(staleRunId)) {
          finalizedStaleRunIdsRef.current.add(staleRunId);
          void telemetryTracker.onSessionFinalized({
            attemptId: staleRunId,
            outcome: 'abandoned_stale',
            sessionType: remote.sessionType,
            plannedDurationSeconds: remote.totalSeconds || dur,
            remainingSecondsAtEnd,
            cycleIndex: remote.currentCycle || 1,
            tagId: remote.activeTagId ?? null,
            settings: refs.settingsRef.current,
            dailyGoalMinutes: refs.profileRef.current.dailyGoalMinutes ?? 120,
            wasStarted: true,
            targetEndTimeMs,
          });
        }

        commitTimerSnapshot({
          sessionType: resolvedSessionType,
          status: 'IDLE',
          currentCycle: resolvedCycle,
          totalSeconds: dur,
          remainingSeconds: dur,
          targetEndTime: null,
          timerRunId: null,
          activeTagId: remote.activeTagId,
        });
        void wakeLockService.release();

        const resetDayKey = isFromPreviousDay ? getLogicalDayKey(wallNowMs) : undefined;
        if (resetDayKey) {
          setLastResetDayKey(resetDayKey);
        }

        if (viaPublishLocal) {
          publishLocalTimerState(
            {
              sessionType: resolvedSessionType,
              status: 'IDLE',
              remainingSeconds: dur,
              totalSeconds: dur,
              targetEndTime: null,
              currentCycle: resolvedCycle,
              activeTagId: remote.activeTagId ?? null,
              timerRunId: null,
              lastResetDayKey: resetDayKey,
              updatedAtMs: nowMs,
            },
            false,
            {
              onlyIfNotRunning: true,
              expectedUpdatedAtMs: remote.updatedAtMs,
              lastResetDayKey: resetDayKey,
            }
          );
        } else if (isOnlineAndConnected()) {
          convexTimerMutationsRef.current
            .resetTimer({
              sessionType: resolvedSessionType,
              durationSeconds: dur,
              currentCycle: resolvedCycle,
              tagId: remote.activeTagId || undefined,
              lastResetDayKey: resetDayKey,
              ...(remote.timerRunId
                ? { expectedTimerRunId: remote.timerRunId }
                : { onlyIfNotRunning: true, expectedUpdatedAtMs: remote.updatedAtMs }),
            })
            .catch(() => {});
        }
      };

      if (remote.status === 'RUNNING' && remote.targetEndTime) {
        const diffMs = remote.targetEndTime - now;
        const resolvedTotalSeconds =
          typeof remote.totalSeconds === 'number' &&
          Number.isFinite(remote.totalSeconds) &&
          remote.totalSeconds > 0
            ? remote.totalSeconds
            : getDurationForType(remote.sessionType);
        const rawDiffSec = Math.max(0, Math.ceil(diffMs / 1000));
        const diffSec = Math.min(resolvedTotalSeconds, rawDiffSec);

        if (diffMs < -900000) {
          const isFromPreviousDay =
            getLogicalDayKey(remote.targetEndTime) !== getLogicalDayKey(now) &&
            now - remote.targetEndTime >= INACTIVITY_THRESHOLD_MS;
          resetStaleRemoteTimer(isFromPreviousDay, 0, remote.targetEndTime, false);
          return;
        }

        if (refs.settingsRef.current.keepAwake !== false) {
          void wakeLockService.acquire();
        }
        commitTimerSnapshot({
          sessionType: remote.sessionType,
          status: 'RUNNING',
          currentCycle: remote.currentCycle || 1,
          totalSeconds: resolvedTotalSeconds,
          remainingSeconds: diffSec,
          targetEndTime: remote.targetEndTime,
          timerRunId: remote.timerRunId || null,
          activeTagId: remote.activeTagId,
        });
        if (remoteAutoStartedNextInterval && remote.timerRunId && diffSec > 0) {
          void telemetryTracker.onSessionStarted({
            attemptId: remote.timerRunId,
            sessionType: remote.sessionType,
            plannedDurationSeconds: resolvedTotalSeconds,
            cycleIndex: remote.currentCycle || 1,
            tagId: remote.activeTagId ?? null,
            autoStarted: true,
            settings: refs.settingsRef.current,
            dailyGoalMinutes: refs.profileRef.current.dailyGoalMinutes ?? 120,
            targetEndTimeMs: remote.targetEndTime,
            nowMs: now,
          });
        }
        refs.lastTickWallMsRef.current = Date.now();
      } else if (remote.status === 'PAUSED') {
        const PAUSED_TTL_MS = 24 * 60 * 60 * 1000;
        const isPausedFromPreviousDay =
          getLogicalDayKey(remote.updatedAtMs) !== getLogicalDayKey(wallNowMs) &&
          nowMs - remote.updatedAtMs >= INACTIVITY_THRESHOLD_MS;
        if (isPausedFromPreviousDay || nowMs - remote.updatedAtMs > PAUSED_TTL_MS) {
          resetStaleRemoteTimer(isPausedFromPreviousDay, remote.remainingSeconds, null, true);
          return;
        }

        const resolvedTotalSeconds =
          typeof remote.totalSeconds === 'number' &&
          Number.isFinite(remote.totalSeconds) &&
          remote.totalSeconds > 0
            ? remote.totalSeconds
            : getDurationForType(remote.sessionType);
        const clampedPausedRemaining = Math.min(
          resolvedTotalSeconds,
          Math.max(0, remote.remainingSeconds)
        );

        commitTimerSnapshot({
          sessionType: remote.sessionType,
          status: 'PAUSED',
          currentCycle: remote.currentCycle || 1,
          totalSeconds: resolvedTotalSeconds,
          remainingSeconds: clampedPausedRemaining,
          targetEndTime: null,
          timerRunId: remote.timerRunId || null,
          activeTagId: remote.activeTagId,
        });
        void wakeLockService.release();
      } else {
        const isFromPreviousDay =
          getLogicalDayKey(remote.updatedAtMs) !== getLogicalDayKey(wallNowMs) &&
          nowMs - remote.updatedAtMs >= INACTIVITY_THRESHOLD_MS;
        const resolvedSessionType = isFromPreviousDay ? 'WORK' : remote.sessionType;
        const resolvedCycle = isFromPreviousDay ? 1 : (remote.currentCycle || 1);
        const nextStatus: TimerStatus =
          isFromPreviousDay || remote.status === 'COMPLETED' ? 'IDLE' : remote.status;
        const dur = isFromPreviousDay
          ? getDurationForType('WORK')
          : remote.remainingSeconds && remote.remainingSeconds > 0
            ? remote.remainingSeconds
            : remote.status === 'COMPLETED' && remote.totalSeconds && remote.totalSeconds > 0
              ? remote.totalSeconds
              : getDurationForType(remote.sessionType);
        const tot = isFromPreviousDay
          ? dur
          : remote.totalSeconds && remote.totalSeconds > 0
            ? remote.totalSeconds
            : dur;

        commitTimerSnapshot({
          sessionType: resolvedSessionType,
          status: nextStatus,
          currentCycle: resolvedCycle,
          totalSeconds: tot,
          remainingSeconds: dur,
          targetEndTime: null,
          timerRunId: remote.timerRunId || null,
          activeTagId: remote.activeTagId,
        });
        void wakeLockService.release();

        if (isFromPreviousDay) {
          const todayKey = getLogicalDayKey(wallNowMs);
          setLastResetDayKey(todayKey);
          if (
            remote.sessionType !== 'WORK' ||
            (remote.currentCycle || 1) !== 1 ||
            remote.remainingSeconds !== dur ||
            remote.totalSeconds !== dur ||
            remote.lastResetDayKey !== todayKey
          ) {
            publishLocalTimerState(
              {
                sessionType: 'WORK',
                status: 'IDLE',
                remainingSeconds: dur,
                totalSeconds: dur,
                targetEndTime: null,
                currentCycle: 1,
                activeTagId: remote.activeTagId ?? null,
                timerRunId: null,
                lastResetDayKey: todayKey,
                updatedAtMs: nowMs,
              },
              false,
              {
                onlyIfIdle: true,
                expectedUpdatedAtMs: remote.updatedAtMs,
                lastResetDayKey: todayKey,
              }
            );
          }
        }
      }
    },
    [
      isOnlineAndConnected,
      getServerAlignedNowMs,
      commitTimerSnapshot,
      getDurationForType,
      dispatchCompletionAlert,
      triggerCompletionConfetti,
      publishLocalTimerState,
      refs,
    ]
  );

  applyRemoteStateRef.current = applyRemoteState;

  const flushPendingLocalPublish = useCallback((): boolean => {
    const pending = pendingPublishRef.current;
    if (!pending || !isOnlineAndConnected()) return false;
    if (pending.inFlight) return true;
    publishRetryCountRef.current = 0;
    clearPublishRetry();
    return dispatchTimerMutation(pending);
  }, [isOnlineAndConnected, clearPublishRetry, dispatchTimerMutation]);

  const promoteLocalActiveTimerIfNewer = useCallback(
    (remote: typeof remoteTimer) => {
      if (isCachePreviewRef?.current) return false;
      if (!isOnlineAndConnected() || refs.statusRef.current !== 'RUNNING') return false;

      const nowAligned = getServerAlignedNowMs();
      const targetEnd = refs.targetEndTimeRef.current;
      if (!targetEnd || targetEnd <= nowAligned) return false;

      const remoteIsEmptyOrOlderInactive =
        remote === null ||
        (remote !== undefined &&
          (remote.status === 'IDLE' || remote.status === 'PAUSED') &&
          refs.localUpdatedAtRef.current > remote.updatedAtMs);

      if (!remoteIsEmptyOrOlderInactive) return false;

      const remainingSec = Math.max(
        1,
        Math.min(refs.totalSecondsRef.current, Math.ceil((targetEnd - nowAligned) / 1000))
      );
      publishLocalTimerState(
        {
          sessionType: refs.sessionTypeRef.current,
          status: 'RUNNING',
          remainingSeconds: remainingSec,
          totalSeconds: refs.totalSecondsRef.current,
          targetEndTime: targetEnd,
          currentCycle: refs.currentCycleRef.current,
          activeTagId: refs.activeTagIdRef.current,
          timerRunId: refs.timerRunIdRef.current || `run-${nowAligned}`,
          updatedAtMs: Math.max(refs.localUpdatedAtRef.current, nowAligned),
        },
        false
      );
      return true;
    },
    [isCachePreviewRef, isOnlineAndConnected, refs, getServerAlignedNowMs, publishLocalTimerState]
  );

  const acknowledgeRemoteRunIfActive = useCallback(
    (remote: NonNullable<typeof remoteTimer>) => {
      if (
        remote.status === 'RUNNING' &&
        remote.timerRunId &&
        (remote.serverAutoStartStreak ?? 0) > 0 &&
        isOnlineAndConnected() &&
        !acknowledgedRunIdsRef.current.has(remote.timerRunId) &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
        const runId = remote.timerRunId;
        const requestSentWallMs = Date.now();
        acknowledgedRunIdsRef.current.add(runId);
        convexTimerMutationsRef.current
          .acknowledgeActive({ timerRunId: runId })
          .then((res: any) => {
            if (res && typeof res === 'object') {
              recordServerClockSample(res.serverNowMs, requestSentWallMs);
            }
          })
          .catch(() => {
            acknowledgedRunIdsRef.current.delete(runId);
          });
      }
    },
    [isOnlineAndConnected, recordServerClockSample]
  );

  useEffect(() => {
    if (!isConvexConfigured || !hasResolvedRemoteTimer) return;

    let wasCachePreview = false;
    if (!hasReconciledSignInRef.current) {
      hasReconciledSignInRef.current = true;
      isInitialMountDoneRef.current = true;
      wasCachePreview = Boolean(isCachePreviewRef?.current);
      const promoted = flushPendingLocalPublish() || promoteLocalActiveTimerIfNewer(remoteTimer);
      if (isCachePreviewRef) {
        isCachePreviewRef.current = false;
      }
      if (promoted) return;
    } else if (isCachePreviewRef?.current) {
      wasCachePreview = true;
      isCachePreviewRef.current = false;
    }

    if (!remoteTimer) {
      if (wasCachePreview) {
        const workDuration = getDurationForType('WORK');
        refs.localUpdatedAtRef.current = 0;
        commitTimerSnapshot({
          sessionType: 'WORK',
          status: 'IDLE',
          currentCycle: 1,
          totalSeconds: workDuration,
          remainingSeconds: workDuration,
          targetEndTime: null,
          timerRunId: null,
        });
        wakeLockService.release();
      }
      return;
    }

    const hasRecentLocalAction = Date.now() - refs.lastLocalActionWallMsRef.current < 1500;
    const isNewer = remoteTimer.updatedAtMs > refs.localUpdatedAtRef.current;
    const isServerCompletionOfCurrentRun = Boolean(
      refs.timerRunIdRef.current &&
        remoteTimer.lastCompletedTimerRunId === refs.timerRunIdRef.current
    );

    const pending = pendingPublishRef.current;
    if (pending) {
      if (isServerCompletionOfCurrentRun || remoteTimer.updatedAtMs > pending.payload.updatedAtMs) {
        clearPendingPublish();
      } else if (flushPendingLocalPublish()) {
        return;
      }
    }

    if (!hasRecentLocalAction || isNewer || isServerCompletionOfCurrentRun) {
      applyRemoteStateRef.current(toRemoteTimerState(remoteTimer), isServerCompletionOfCurrentRun);
    }

    if (remoteTimer.status === 'RUNNING') {
      syncClockIfNeeded();
    }
    acknowledgeRemoteRunIfActive(remoteTimer);
  }, [
    remoteTimer,
    hasResolvedRemoteTimer,
    isConvexConfigured,
    isCachePreviewRef,
    refs,
    getDurationForType,
    commitTimerSnapshot,
    clearPendingPublish,
    flushPendingLocalPublish,
    promoteLocalActiveTimerIfNewer,
    syncClockIfNeeded,
    acknowledgeRemoteRunIfActive,
  ]);

  useEffect(() => {
    const wasConnected = prevConnectedRef.current;
    prevConnectedRef.current = isConvexConnected;
    if (!wasConnected && isConvexConnected) {
      hasServerClockSampleRef.current = false;
      if (flushPendingLocalPublish()) {
        return;
      }
      if (hasResolvedRemoteTimer) {
        const latestRemote = remoteTimerRef.current;
        if (!promoteLocalActiveTimerIfNewer(latestRemote) && latestRemote) {
          applyRemoteStateRef.current(toRemoteTimerState(latestRemote));
          if (latestRemote.status === 'RUNNING') {
            syncClockIfNeeded();
          }
        }
      }
    }
  }, [
    isConvexConnected,
    hasResolvedRemoteTimer,
    flushPendingLocalPublish,
    promoteLocalActiveTimerIfNewer,
    syncClockIfNeeded,
  ]);

  useEffect(() => {
    if (!isConvexConfigured) return;

    const handleWakeResync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (flushPendingLocalPublish()) return;
      const latestRemote = remoteTimerRef.current;
      if (!latestRemote) return;
      if (Date.now() - refs.lastLocalActionWallMsRef.current < 1500) return;

      const nowAligned = getServerAlignedNowMs();
      const isNewer = latestRemote.updatedAtMs > refs.localUpdatedAtRef.current;
      const isSameOrUnhydrated =
        refs.localUpdatedAtRef.current === 0 ||
        latestRemote.updatedAtMs >= refs.localUpdatedAtRef.current;
      const missedRunningRemote =
        latestRemote.status === 'RUNNING' &&
        typeof latestRemote.targetEndTime === 'number' &&
        latestRemote.targetEndTime > nowAligned &&
        isSameOrUnhydrated &&
        (refs.statusRef.current !== 'RUNNING' ||
          (latestRemote.timerRunId ?? null) !== refs.timerRunIdRef.current);

      if (isNewer || missedRunningRemote) {
        const snapshot = toRemoteTimerState(latestRemote);
        delete snapshot.serverNowMs;
        applyRemoteStateRef.current(snapshot);
      }

      if (latestRemote.status === 'RUNNING') {
        syncClockIfNeeded();
      }
      acknowledgeRemoteRunIfActive(latestRemote);
    };

    document.addEventListener('visibilitychange', handleWakeResync);
    window.addEventListener('pageshow', handleWakeResync);
    window.addEventListener('focus', handleWakeResync);
    window.addEventListener('online', handleWakeResync);

    return () => {
      document.removeEventListener('visibilitychange', handleWakeResync);
      window.removeEventListener('pageshow', handleWakeResync);
      window.removeEventListener('focus', handleWakeResync);
      window.removeEventListener('online', handleWakeResync);
    };
  }, [
    isConvexConfigured,
    refs,
    getServerAlignedNowMs,
    flushPendingLocalPublish,
    syncClockIfNeeded,
    acknowledgeRemoteRunIfActive,
  ]);

  return {
    isOnlineAndConnected,
    publishLocalTimerState,
    publishTagUpdate,
    applyRemoteState,
    isInitialMountDoneRef,
    hasResolvedRemoteTimer,
    hasResolvedRemoteTimerRef,
    remoteTimer,
    remoteTimerRef,
    isConvexConfigured,
  };
};
