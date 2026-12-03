import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { CompletedSession } from '../../types/session';
import { sessionRepository } from '../../context/services';
import { useAuthProfile } from '../../context/AuthProfileContext';
import { markGuestDataModified } from '../../services/sync/offlineOutbox';

interface UseSessionsDataParams {
  isAuthenticated: boolean;
  isLoggingOut?: boolean;
  isAdoptionPaused?: boolean;
  isExpectingCloudSession?: boolean;
  convexSync: ReturnType<typeof useAuthProfile>['convexSync'];
}

export function useSessionsData({
  isAuthenticated,
  isLoggingOut = false,
  isExpectingCloudSession = false,
  convexSync,
}: UseSessionsDataParams) {
  const { isConvexConfigured, convexSessions, mutations: convexMutations } = convexSync;
  const isCloudMode = isConvexConfigured && isAuthenticated;
  const isExpectingCloudSessionRef = useRef<boolean>(isExpectingCloudSession);
  isExpectingCloudSessionRef.current = isExpectingCloudSession;

  const [guestSessions, setGuestSessions] = useState<CompletedSession[]>([]);
  const wasAuthenticatedRef = useRef<boolean>(isAuthenticated);
  const hasLoadedGuestRef = useRef<boolean>(false);

  // Clear in-memory guest sessions on sign-out/session-expiry BEFORE the lazy-load
  // effect evaluates so pre-sign-in localStorage data can never overwrite [].
  useEffect(() => {
    const wasAuth = wasAuthenticatedRef.current;
    wasAuthenticatedRef.current = isAuthenticated;
    if (wasAuth && !isAuthenticated) {
      hasLoadedGuestRef.current = true;
      setGuestSessions([]);
    }
  }, [isAuthenticated]);

  // Lazy-load guest sessions from localStorage only when actually in guest mode
  useEffect(() => {
    if (
      isCloudMode ||
      isExpectingCloudSession ||
      isLoggingOut ||
      hasLoadedGuestRef.current
    ) {
      return;
    }
    let cancelled = false;
    sessionRepository.getAll().then((loaded) => {
      if (!cancelled) {
        hasLoadedGuestRef.current = true;
        setGuestSessions(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isCloudMode, isExpectingCloudSession, isLoggingOut]);

  // When signed in, Convex query is the direct source of truth.
  const sessions = useMemo<CompletedSession[]>(() => {
    if (isCloudMode) {
      return Array.isArray(convexSessions) ? (convexSessions as CompletedSession[]) : [];
    }
    return guestSessions;
  }, [isCloudMode, convexSessions, guestSessions]);

  const recordSession = useCallback(
    async (
      sessionData: Omit<CompletedSession, 'id'> & { id?: string }
    ): Promise<CompletedSession> => {
      if (isCloudMode) {
        const serverSession = await convexMutations.recordSession({
          tagId: sessionData.tagId || undefined,
          sessionType: sessionData.sessionType,
          durationSeconds: sessionData.durationSeconds,
          completedAt: sessionData.completedAt,
          timerRunId: sessionData.timerRunId || undefined,
        });
        return {
          id: serverSession?.id ?? sessionData.id ?? `session-${Date.now()}`,
          tagId: serverSession?.tagId ?? sessionData.tagId ?? null,
          sessionType: sessionData.sessionType,
          durationSeconds: sessionData.durationSeconds,
          completedAt: serverSession?.completedAt ?? sessionData.completedAt,
          ...(sessionData.timerRunId ? { timerRunId: sessionData.timerRunId } : {}),
        };
      }

      if (isExpectingCloudSessionRef.current) {
        throw new Error('Cloud session is still syncing. Please try again in a moment.');
      }

      const created = await sessionRepository.add(sessionData);
      markGuestDataModified();
      setGuestSessions((prev) => {
        if (prev.some((s) => s.id === created.id)) return prev;
        return [...prev, created].sort(
          (a, b) => new Date(a.completedAt).getTime() - new Date(b.completedAt).getTime()
        );
      });
      return created;
    },
    [isCloudMode, convexMutations]
  );

  return {
    sessions,
    setSessions: setGuestSessions,
    recordSession,
  };
}
