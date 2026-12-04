import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { SessionType, TimerStatus } from '../types/timer';
import { UserSettings, DEFAULT_SETTINGS } from '../types/settings';
import { DEFAULT_TAGS } from '../types/tag';
import { CLOUD_HYDRATION_TIMEOUT_MS, useAuthProfile } from './AuthProfileContext';
import { useData } from './DataContext';
import { wakeLockService } from '../services/screen/WakeLockService';
import { getDurationForType as getBaseDurationForType } from '../utils/timerTransitions';
import {
  DEVICE_ID,
  SavedTimerState,
  loadInitialTimerState,
  saveTimerState,
} from './timer/timerPersistence';
import {
  patchCloudSnapshot,
  projectCachedTimerState,
} from '../services/storage/cloudSnapshotCache';
import { useTimerAlerts } from './timer/useTimerAlerts';
import {
  TimerSharedRefs,
  TimerSnapshot,
  useTimerCloudSync,
} from './timer/useTimerCloudSync';
import { useTimerWorker } from './timer/useTimerWorker';
import { useTimerNewDayReset } from './timer/useTimerNewDayReset';
import { useTimerActions } from './timer/useTimerActions';
import { telemetryTracker } from './services';

export interface TimerContextValue {
  sessionType: SessionType;
  status: TimerStatus;
  remainingSeconds: number;
  totalSeconds: number;
  targetEndTime: number | null;
  getServerAlignedNowMs: () => number;
  currentCycle: number;
  maxCycles: number;
  isTimerHydrating: boolean;
  isTimerSkeleton: boolean;
  toggleStartPause: () => void;
  resetTimer: () => void;
  skipInterval: () => void;
  previousInterval: () => void;
}

const TimerContext = createContext<TimerContextValue | null>(null);

export const TimerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    settings,
    profile,
    sound,
    notifications,
    isAuthenticated,
    isAuthLoading,
    isExpectingCloudSession,
    isCloudUserHydrating,
    cloudSnapshot,
    convexSync,
  } = useAuthProfile();

  const { activeTagId, setActiveTagId, recordSession, sessions, resetEvent } = useData();

  const getDurationForType = useCallback(
    (type: SessionType): number => getBaseDurationForType(type, settings),
    [settings]
  );

  const hasCachedTimerSnapshot = Boolean(
    cloudSnapshot?.timer && cloudSnapshot?.settings && Array.isArray(cloudSnapshot?.tags)
  );

  const [initialState] = useState<SavedTimerState>(() => {
    if (isExpectingCloudSession && hasCachedTimerSnapshot && cloudSnapshot?.timer) {
      return projectCachedTimerState(cloudSnapshot.timer, settings.workDurationMinutes);
    }
    if (isExpectingCloudSession) {
      const defaultSec = Math.max(1, Math.round(settings.workDurationMinutes * 60));
      return {
        sessionType: 'WORK',
        status: 'IDLE',
        currentCycle: 1,
        remainingSeconds: defaultSec,
        totalSeconds: defaultSec,
        targetEndTime: null,
        timerRunId: null,
        updatedAtMs: 0,
        activeTagId,
        deviceId: DEVICE_ID,
        lastActiveAtMs: Date.now(),
        wasHidden: false,
      };
    }
    return loadInitialTimerState(settings.workDurationMinutes);
  });

  const [sessionType, setSessionType] = useState<SessionType>(initialState.sessionType);
  const [status, setStatus] = useState<TimerStatus>(initialState.status);
  const [currentCycle, setCurrentCycle] = useState<number>(initialState.currentCycle);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(initialState.remainingSeconds);
  const [totalSeconds, setTotalSeconds] = useState<number>(initialState.totalSeconds);
  const [targetEndTime, setTargetEndTime] = useState<number | null>(initialState.targetEndTime);

  const targetEndTimeRef = useRef<number | null>(initialState.targetEndTime);
  targetEndTimeRef.current = targetEndTime;
  const localUpdatedAtRef = useRef<number>(
    typeof initialState.updatedAtMs === 'number' ? initialState.updatedAtMs : 0
  );
  const lastLocalActionWallMsRef = useRef<number>(0);
  const timerRunIdRef = useRef<string | null>(initialState.timerRunId || null);
  const prevActiveTagIdRef = useRef<string | null>(activeTagId);
  const lastTickWallMsRef = useRef<number>(Date.now());
  const sessionTypeRef = useRef<SessionType>(sessionType);
  sessionTypeRef.current = sessionType;
  const statusRef = useRef<TimerStatus>(status);
  statusRef.current = status;
  const currentCycleRef = useRef<number>(currentCycle);
  currentCycleRef.current = currentCycle;
  const totalSecondsRef = useRef<number>(totalSeconds);
  totalSecondsRef.current = totalSeconds;
  const remainingSecondsRef = useRef<number>(remainingSeconds);
  remainingSecondsRef.current = remainingSeconds;
  const settingsRef = useRef<UserSettings>(settings);
  settingsRef.current = settings;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const activeTagIdRef = useRef<string | null>(activeTagId);
  activeTagIdRef.current = activeTagId;
  const isAuthenticatedRef = useRef<boolean>(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;
  const isConvexConnectedRef = useRef<boolean>(convexSync.isConvexConnected);
  isConvexConnectedRef.current = convexSync.isConvexConnected;
  const isDevicePushRegisteredRef = useRef<boolean | undefined>(
    convexSync.devicePushStatus?.registered
  );
  isDevicePushRegisteredRef.current = convexSync.devicePushStatus?.registered;

  const isCachePreviewRef = useRef<boolean>(
    Boolean(isExpectingCloudSession && hasCachedTimerSnapshot)
  );
  const isExpectingCloudSessionRef = useRef<boolean>(isExpectingCloudSession);
  isExpectingCloudSessionRef.current = isExpectingCloudSession;
  const wasExpectingCloudSessionRef = useRef<boolean>(isExpectingCloudSession);

  const serverClockOffsetMsRef = useRef<number>(0);
  const locallyCompletedRunIdsRef = useRef<Set<string>>(new Set());
  const wakeDeferredAtMsRef = useRef<number>(0);
  const wasAuthenticatedRef = useRef<boolean>(isAuthenticated);
  const lastHandledResetIdRef = useRef<number>(0);
  const handleCompleteRef = useRef<(silent?: boolean) => void>(() => {});

  const refs = useMemo<TimerSharedRefs>(
    () => ({
      isAuthenticatedRef,
      isConvexConnectedRef,
      sessionTypeRef,
      statusRef,
      currentCycleRef,
      totalSecondsRef,
      remainingSecondsRef,
      targetEndTimeRef,
      timerRunIdRef,
      localUpdatedAtRef,
      lastLocalActionWallMsRef,
      lastTickWallMsRef,
      activeTagIdRef,
      prevActiveTagIdRef,
      serverClockOffsetMsRef,
      locallyCompletedRunIdsRef,
      settingsRef,
      profileRef,
      handleCompleteRef,
    }),
    []
  );

  const getServerAlignedNowMs = useCallback(
    () => Date.now() + serverClockOffsetMsRef.current,
    []
  );

  const commitTimerSnapshot = useCallback(
    (snapshot: TimerSnapshot) => {
      if (snapshot.sessionType !== undefined) {
        sessionTypeRef.current = snapshot.sessionType;
        setSessionType(snapshot.sessionType);
      }
      if (snapshot.currentCycle !== undefined) {
        currentCycleRef.current = snapshot.currentCycle;
        setCurrentCycle(snapshot.currentCycle);
      }
      if (snapshot.totalSeconds !== undefined) {
        totalSecondsRef.current = snapshot.totalSeconds;
        setTotalSeconds(snapshot.totalSeconds);
      }
      statusRef.current = snapshot.status;
      remainingSecondsRef.current = snapshot.remainingSeconds;
      targetEndTimeRef.current = snapshot.targetEndTime;
      timerRunIdRef.current = snapshot.timerRunId;
      if (snapshot.activeTagId !== undefined) {
        activeTagIdRef.current = snapshot.activeTagId;
        prevActiveTagIdRef.current = snapshot.activeTagId;
        setActiveTagId(snapshot.activeTagId);
      }
      setStatus(snapshot.status);
      setRemainingSeconds(snapshot.remainingSeconds);
      setTargetEndTime(snapshot.targetEndTime);
    },
    [setActiveTagId]
  );

  const {
    dispatchCompletionAlert,
    triggerCompletionConfetti,
  } = useTimerAlerts({
    timerRunIdRef,
    settingsRef,
    sound,
    notifications,
    isAuthenticatedRef,
    isConvexConnectedRef,
    isDevicePushRegisteredRef,
  });

  const {
    isOnlineAndConnected,
    publishLocalTimerState,
    publishTagUpdate,
    isInitialMountDoneRef,
    hasResolvedRemoteTimer,
    hasResolvedRemoteTimerRef,
    remoteTimer,
    remoteTimerRef,
    isConvexConfigured,
  } = useTimerCloudSync({
    isAuthenticated,
    isAuthLoading,
    isConvexConnected: convexSync.isConvexConnected,
    isCachePreviewRef,
    refs,
    getServerAlignedNowMs,
    commitTimerSnapshot,
    getDurationForType,
    dispatchCompletionAlert,
    triggerCompletionConfetti,
  });

  const [timerHydrationTimedOut, setTimerHydrationTimedOut] = useState<boolean>(false);
  const timerHydrationDeadlineMsRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isExpectingCloudSession || (hasResolvedRemoteTimer && !isCloudUserHydrating)) {
      timerHydrationDeadlineMsRef.current = null;
      setTimerHydrationTimedOut(false);
      return;
    }
    if (!isAuthLoading && typeof navigator !== 'undefined' && navigator.onLine === false) {
      timerHydrationDeadlineMsRef.current = null;
      setTimerHydrationTimedOut(true);
      return;
    }
    if (timerHydrationDeadlineMsRef.current === null) {
      timerHydrationDeadlineMsRef.current = Date.now() + CLOUD_HYDRATION_TIMEOUT_MS;
    }
    const remainingMs = Math.max(0, timerHydrationDeadlineMsRef.current - Date.now());
    if (remainingMs === 0) {
      setTimerHydrationTimedOut(true);
      return;
    }
    const timer = setTimeout(() => {
      setTimerHydrationTimedOut(true);
    }, remainingMs);
    return () => clearTimeout(timer);
  }, [isExpectingCloudSession, hasResolvedRemoteTimer, isCloudUserHydrating, isAuthLoading]);

  const isTimerHydrating =
    isExpectingCloudSession &&
    (!hasResolvedRemoteTimer || isCloudUserHydrating) &&
    !timerHydrationTimedOut;
  const isTimerSkeleton = isTimerHydrating && !hasCachedTimerSnapshot;

  const isTimerHydratingRef = useRef<boolean>(isTimerHydrating);
  isTimerHydratingRef.current = isTimerHydrating;

  const {
    handleComplete,
    handleStaleExpiration,
    reset: rawReset,
    skip: rawSkip,
    previousInterval: rawPreviousInterval,
    toggleStartPause: rawToggleStartPause,
  } = useTimerActions({
    refs,
    isOnlineAndConnected,
    getServerAlignedNowMs,
    commitTimerSnapshot,
    setRemainingSeconds,
    getDurationForType,
    sound,
    dispatchCompletionAlert,
    triggerCompletionConfetti,
    recordSession,
    publishLocalTimerState,
  });

  const toggleStartPause = useCallback(() => {
    if (isTimerHydratingRef.current) return;
    if (isExpectingCloudSessionRef.current && !isAuthenticatedRef.current) return;
    const wasCachePreview = isCachePreviewRef.current;
    isCachePreviewRef.current = false;
    if (
      wasCachePreview &&
      statusRef.current === 'RUNNING' &&
      targetEndTimeRef.current !== null &&
      targetEndTimeRef.current <= getServerAlignedNowMs()
    ) {
      const duration = getDurationForType(sessionTypeRef.current);
      localUpdatedAtRef.current = 0;
      commitTimerSnapshot({
        status: 'IDLE',
        remainingSeconds: duration,
        totalSeconds: duration,
        targetEndTime: null,
        timerRunId: null,
      });
      wakeLockService.release();
      return;
    }
    rawToggleStartPause();
  }, [rawToggleStartPause, getServerAlignedNowMs, getDurationForType, commitTimerSnapshot]);

  const reset = useCallback(() => {
    if (isTimerHydratingRef.current) return;
    if (isExpectingCloudSessionRef.current && !isAuthenticatedRef.current) return;
    isCachePreviewRef.current = false;
    rawReset();
  }, [rawReset]);

  const skip = useCallback(() => {
    if (isTimerHydratingRef.current) return;
    if (isExpectingCloudSessionRef.current && !isAuthenticatedRef.current) return;
    isCachePreviewRef.current = false;
    rawSkip();
  }, [rawSkip]);

  const previousInterval = useCallback(() => {
    if (isTimerHydratingRef.current) return;
    if (isExpectingCloudSessionRef.current && !isAuthenticatedRef.current) return;
    isCachePreviewRef.current = false;
    rawPreviousInterval();
  }, [rawPreviousInterval]);

  handleCompleteRef.current = handleComplete;

  // Persist live remoteTimer to the read-only cold-start cloud snapshot cache
  useEffect(() => {
    if (!isAuthenticated || !convexSync.convexUser?.id || !hasResolvedRemoteTimer) return;
    if (remoteTimer) {
      patchCloudSnapshot(convexSync.convexUser.id, {
        timer: {
          sessionType: remoteTimer.sessionType,
          status: remoteTimer.status,
          currentCycle: remoteTimer.currentCycle,
          remainingSeconds: remoteTimer.remainingSeconds,
          totalSeconds: remoteTimer.totalSeconds,
          targetEndTime: remoteTimer.targetEndTime ?? null,
          activeTagId: remoteTimer.activeTagId ?? null,
          updatedAtMs: remoteTimer.updatedAtMs,
          lastResetDayKey: remoteTimer.lastResetDayKey ?? null,
        },
      });
    } else if (remoteTimer === null) {
      patchCloudSnapshot(convexSync.convexUser.id, { timer: undefined });
    }
  }, [isAuthenticated, convexSync.convexUser?.id, hasResolvedRemoteTimer, remoteTimer]);

  // Update IDLE duration when settings change
  useEffect(() => {
    if (isTimerSkeleton || isTimerHydrating || isCachePreviewRef.current) return;
    if (status !== 'IDLE') return;
    const newDuration = getDurationForType(sessionType);
    if (totalSecondsRef.current === newDuration && remainingSecondsRef.current === newDuration) {
      return;
    }
    totalSecondsRef.current = newDuration;
    remainingSecondsRef.current = newDuration;
    setTotalSeconds(newDuration);
    setRemainingSeconds(newDuration);

    const isCloudReady =
      isConvexConfigured &&
      hasResolvedRemoteTimerRef.current &&
      !isTimerHydratingRef.current &&
      !isCachePreviewRef.current;
    const canPublishRemote =
      (isInitialMountDoneRef.current || isCloudReady) &&
      !isTimerHydratingRef.current &&
      !isCachePreviewRef.current &&
      (!isConvexConfigured ||
        (!isAuthenticatedRef.current && !isExpectingCloudSessionRef.current) ||
        hasResolvedRemoteTimerRef.current) &&
      remoteTimerRef.current?.status !== 'RUNNING' &&
      remoteTimerRef.current?.status !== 'PAUSED';

    if (canPublishRemote) {
      publishLocalTimerState(
        {
          sessionType: sessionTypeRef.current,
          status: 'IDLE',
          remainingSeconds: newDuration,
          totalSeconds: newDuration,
          targetEndTime: null,
          currentCycle: currentCycleRef.current,
          activeTagId: activeTagIdRef.current,
          timerRunId: null,
          updatedAtMs: getServerAlignedNowMs(),
        },
        false,
        { onlyIfIdle: true }
      );
    }
  }, [
    isTimerSkeleton,
    isTimerHydrating,
    sessionType,
    settings.workDurationMinutes,
    settings.shortBreakDurationMinutes,
    settings.longBreakDurationMinutes,
    status,
    getDurationForType,
    getServerAlignedNowMs,
    publishLocalTimerState,
    isInitialMountDoneRef,
    hasResolvedRemoteTimerRef,
    remoteTimerRef,
    isConvexConfigured,
  ]);

  // Publish activeTagId changes after initial hydration
  useEffect(() => {
    if (prevActiveTagIdRef.current === activeTagId) return;
    prevActiveTagIdRef.current = activeTagId;
    const isCloudReady =
      isConvexConfigured &&
      hasResolvedRemoteTimerRef.current &&
      !isTimerHydratingRef.current &&
      !isCachePreviewRef.current;
    if (
      (!isInitialMountDoneRef.current && !isCloudReady) ||
      isTimerHydratingRef.current ||
      isCachePreviewRef.current ||
      (isConvexConfigured &&
        (isAuthenticatedRef.current || isExpectingCloudSessionRef.current) &&
        !hasResolvedRemoteTimerRef.current)
    ) {
      return;
    }
    publishTagUpdate(activeTagId);
  }, [
    activeTagId,
    publishTagUpdate,
    isInitialMountDoneRef,
    hasResolvedRemoteTimerRef,
    isConvexConfigured,
  ]);

  // Reset timer state cleanly when signing out so cloud timer state never leaks into guest mode
  useEffect(() => {
    if (isAuthLoading) return;
    const wasAuth = wasAuthenticatedRef.current;
    wasAuthenticatedRef.current = isAuthenticated;
    if (wasAuth && !isAuthenticated) {
      isCachePreviewRef.current = false;
      const defaultDuration = Math.max(1, Math.round(DEFAULT_SETTINGS.workDurationMinutes * 60));
      serverClockOffsetMsRef.current = 0;
      locallyCompletedRunIdsRef.current.clear();
      localUpdatedAtRef.current = 0;
      lastLocalActionWallMsRef.current = 0;
      wakeDeferredAtMsRef.current = 0;
      prevActiveTagIdRef.current = DEFAULT_TAGS[0]?.id ?? null;
      commitTimerSnapshot({
        sessionType: 'WORK',
        status: 'IDLE',
        currentCycle: 1,
        totalSeconds: defaultDuration,
        remainingSeconds: defaultDuration,
        targetEndTime: null,
        timerRunId: null,
      });
      wakeLockService.release();
      telemetryTracker.invalidateDraftCache();
    }
  }, [isAuthenticated, isAuthLoading, commitTimerSnapshot]);

  // Cold-start expected cloud session settled unauthenticated (expired token):
  // discard any cached cloud preview and reload guest timer state without writing cloud preview to guest storage.
  useEffect(() => {
    const wasExpecting = wasExpectingCloudSessionRef.current;
    wasExpectingCloudSessionRef.current = isExpectingCloudSession;
    if (wasExpecting && !isExpectingCloudSession && !isAuthenticated) {
      isCachePreviewRef.current = false;
      wakeLockService.release();
      const guestState = loadInitialTimerState(settingsRef.current.workDurationMinutes);
      localUpdatedAtRef.current =
        typeof guestState.updatedAtMs === 'number' ? guestState.updatedAtMs : 0;
      commitTimerSnapshot({
        sessionType: guestState.sessionType,
        status: guestState.status,
        currentCycle: guestState.currentCycle,
        totalSeconds: guestState.totalSeconds,
        remainingSeconds: guestState.remainingSeconds,
        targetEndTime: guestState.targetEndTime,
        timerRunId: guestState.timerRunId || null,
      });
    }
  }, [isExpectingCloudSession, isAuthenticated, commitTimerSnapshot]);

  // Reset timer state and cancel any active Convex timer on Danger Zone resetAllData
  useEffect(() => {
    if (!resetEvent || resetEvent.id === lastHandledResetIdRef.current) return;
    lastHandledResetIdRef.current = resetEvent.id;

    const { scope } = resetEvent;
    const defaultDuration =
      scope === 'factory-reset'
        ? Math.max(1, Math.round(DEFAULT_SETTINGS.workDurationMinutes * 60))
        : getDurationForType('WORK');
    const nowMs = getServerAlignedNowMs();
    const resetTagId =
      scope === 'factory-reset' ? (DEFAULT_TAGS[0]?.id ?? null) : activeTagIdRef.current;

    isCachePreviewRef.current = false;
    locallyCompletedRunIdsRef.current.clear();
    localUpdatedAtRef.current = nowMs;
    commitTimerSnapshot({
      sessionType: 'WORK',
      status: 'IDLE',
      currentCycle: 1,
      totalSeconds: defaultDuration,
      remainingSeconds: defaultDuration,
      targetEndTime: null,
      timerRunId: null,
    });
    wakeLockService.release();
    telemetryTracker.invalidateDraftCache();

    if (scope === 'factory-reset') {
      prevActiveTagIdRef.current = resetTagId;
    }

    publishLocalTimerState(
      {
        sessionType: 'WORK',
        status: 'IDLE',
        remainingSeconds: defaultDuration,
        totalSeconds: defaultDuration,
        targetEndTime: null,
        currentCycle: 1,
        activeTagId: resetTagId,
        timerRunId: null,
        updatedAtMs: nowMs,
      },
      true
    );
  }, [resetEvent, getDurationForType, getServerAlignedNowMs, commitTimerSnapshot, publishLocalTimerState]);

  const shouldPersistLocally =
    !(isConvexConfigured && (isAuthenticated || isAuthLoading || isExpectingCloudSession)) &&
    !isCachePreviewRef.current;
  const shouldPersistLocallyRef = useRef<boolean>(shouldPersistLocally);
  shouldPersistLocallyRef.current = shouldPersistLocally;

  // Persist timer state to localStorage strictly in guest mode (Convex is source of truth when signed in)
  const persistedRemainingSeconds = status === 'RUNNING' ? null : remainingSeconds;
  useEffect(() => {
    if (!shouldPersistLocallyRef.current) return;
    saveTimerState({
      sessionType: sessionTypeRef.current,
      status: statusRef.current,
      currentCycle: currentCycleRef.current,
      remainingSeconds: remainingSecondsRef.current,
      totalSeconds: totalSecondsRef.current,
      targetEndTime: targetEndTimeRef.current,
      timerRunId: timerRunIdRef.current,
      updatedAtMs: localUpdatedAtRef.current,
      activeTagId: activeTagIdRef.current,
      deviceId: DEVICE_ID,
      lastActiveAtMs: Date.now(),
      wasHidden: typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false,
    });
  }, [
    isConvexConfigured,
    isAuthenticated,
    isAuthLoading,
    isExpectingCloudSession,
    sessionType,
    status,
    currentCycle,
    persistedRemainingSeconds,
    totalSeconds,
    targetEndTime,
    activeTagId,
  ]);

  // Keep AudioContext unlocked on user gestures and recover after sleep/wake, focus return, or audio device switches
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    let gestureArmed = false;
    const handleUnlockGesture = () => {
      gestureArmed = false;
      window.removeEventListener('pointerdown', handleUnlockGesture);
      window.removeEventListener('keydown', handleUnlockGesture);
      if (settingsRef.current.soundEnabled) sound.prepareForPlayback();
    };
    const armUnlockGesture = () => {
      if (gestureArmed || !settingsRef.current.soundEnabled) {
        return;
      }
      gestureArmed = true;
      window.addEventListener('pointerdown', handleUnlockGesture, { passive: true });
      window.addEventListener('keydown', handleUnlockGesture, { passive: true });
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        sound.markStaleForRecovery();
        armUnlockGesture();
      }
    };
    const handleRouteOrFocusRecovery = () => {
      sound.markStaleForRecovery();
      armUnlockGesture();
    };

    if (settings.soundEnabled) armUnlockGesture();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleRouteOrFocusRecovery);
    window.addEventListener('pageshow', handleRouteOrFocusRecovery);
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    mediaDevices?.addEventListener?.('devicechange', handleRouteOrFocusRecovery);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleRouteOrFocusRecovery);
      window.removeEventListener('pageshow', handleRouteOrFocusRecovery);
      mediaDevices?.removeEventListener?.('devicechange', handleRouteOrFocusRecovery);
      if (gestureArmed) {
        window.removeEventListener('pointerdown', handleUnlockGesture);
        window.removeEventListener('keydown', handleUnlockGesture);
      }
    };
  }, [status, settings.soundEnabled, sound]);

  // When signed in and connected to Convex, defer completion to server-scheduled onTimerCompleted.
  // Also defer while cloud hydration, read-only cache preview, or unresolved cloud auth is active
  // so expired cached timers never fire duplicate local completions or write into guest storage.
  const shouldDeferExpiredCompletion = useCallback(() => {
    if (
      isTimerHydratingRef.current ||
      isCachePreviewRef.current ||
      (isExpectingCloudSessionRef.current && !isAuthenticatedRef.current)
    ) {
      return true;
    }
    if (isOnlineAndConnected()) {
      wakeDeferredAtMsRef.current = 0;
      return true;
    }
    if (isConvexConfigured && isAuthenticatedRef.current && !isConvexConnectedRef.current) {
      const nowWall = Date.now();
      if (wakeDeferredAtMsRef.current === 0) {
        wakeDeferredAtMsRef.current = nowWall;
      }
      return nowWall - wakeDeferredAtMsRef.current < 2500;
    }
    wakeDeferredAtMsRef.current = 0;
    return false;
  }, [isOnlineAndConnected, isConvexConfigured]);

  const guardedOnStaleExpiration = useCallback(() => {
    if (
      isTimerHydratingRef.current ||
      isCachePreviewRef.current ||
      (isExpectingCloudSessionRef.current && !isAuthenticatedRef.current)
    ) {
      return;
    }
    handleStaleExpiration();
  }, [handleStaleExpiration]);

  // Synchronously align IDLE duration on the first non-skeleton render when remoteTimer is absent,
  // avoiding a 1-frame 25:00 flash before the passive settings-sync effect commits.
  const expectedIdleDuration =
    !isTimerHydrating && !isCachePreviewRef.current && status === 'IDLE' && !remoteTimer
      ? getDurationForType(sessionType)
      : null;
  const exposedRemainingSeconds =
    expectedIdleDuration !== null ? expectedIdleDuration : remainingSeconds;
  const exposedTotalSeconds =
    expectedIdleDuration !== null ? expectedIdleDuration : totalSeconds;

  useTimerWorker({
    status,
    sessionType,
    remainingSeconds: exposedRemainingSeconds,
    keepAwake: settings.keepAwake !== false,
    statusRef,
    sessionTypeRef,
    currentCycleRef,
    remainingSecondsRef,
    totalSecondsRef,
    targetEndTimeRef,
    timerRunIdRef,
    localUpdatedAtRef,
    activeTagIdRef,
    lastTickWallMsRef,
    getServerAlignedNowMs,
    handleCompleteRef,
    shouldDeferExpiredCompletion,
    shouldPersistLocallyRef,
    isSkeleton: isTimerSkeleton,
    onStaleExpiration: guardedOnStaleExpiration,
    setRemainingSeconds,
  });

  useTimerNewDayReset({
    sessions,
    convexSessions: convexSync.convexSessions,
    lastCloudSessionCompletedAt: convexSync.convexUser?.lastSessionCompletedAt,
    isConvexConfigured,
    isAuthLoading,
    isTimerHydrating,
    hasResolvedRemoteTimer,
    hasResolvedRemoteTimerRef,
    remoteTimerRef,
    refs,
    getServerAlignedNowMs,
    commitTimerSnapshot,
    getDurationForType,
    publishLocalTimerState,
  });

  const value = useMemo<TimerContextValue>(
    () => ({
      sessionType,
      status,
      remainingSeconds: exposedRemainingSeconds,
      totalSeconds: exposedTotalSeconds,
      targetEndTime,
      getServerAlignedNowMs,
      currentCycle,
      maxCycles: settings.longBreakInterval,
      isTimerHydrating,
      isTimerSkeleton,
      toggleStartPause,
      resetTimer: reset,
      skipInterval: skip,
      previousInterval,
    }),
    [
      sessionType,
      status,
      exposedRemainingSeconds,
      exposedTotalSeconds,
      targetEndTime,
      getServerAlignedNowMs,
      currentCycle,
      settings.longBreakInterval,
      isTimerHydrating,
      isTimerSkeleton,
      toggleStartPause,
      reset,
      skip,
      previousInterval,
    ]
  );

  return <TimerContext.Provider value={value}>{children}</TimerContext.Provider>;
};

export const useTimer = (): TimerContextValue => {
  const context = useContext(TimerContext);
  if (!context) {
    throw new Error('useTimer must be used within a TimerProvider');
  }
  return context;
};
