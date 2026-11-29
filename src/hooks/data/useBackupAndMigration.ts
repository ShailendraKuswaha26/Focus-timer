import React, { useCallback, useRef } from 'react';
import { Tag } from '../../types/tag';
import { CompletedSession } from '../../types/session';
import { BackupData, UserProfile } from '../../types/user';
import { CoffeeCup } from '../../types/coffee';
import { LAST_DAY_RESET_STORAGE_KEY } from '../../utils/newDayCheck';
import {
  tagRepository,
  sessionRepository,
  coffeeRepository,
  telemetryTracker,
} from '../../context/services';
import { useAuthProfile } from '../../context/AuthProfileContext';
import { clearCloudSnapshot } from '../../services/storage/cloudSnapshotCache';

export function sanitizeProfileForExport(
  profile: UserProfile | null | undefined
): BackupData['profile'] {
  if (!profile) return undefined;
  return {
    displayName: profile.displayName,
    avatarEmoji: profile.avatarEmoji,
    dailyGoalMinutes: profile.dailyGoalMinutes,
  };
}

interface UseBackupAndMigrationParams {
  isAuthenticated: boolean;
  isExpectingCloudSession?: boolean;
  isCloudUserHydrating?: boolean;
  isCloudWriteBlocked?: boolean;
  profile: ReturnType<typeof useAuthProfile>['profile'];
  settings: ReturnType<typeof useAuthProfile>['settings'];
  resetProfileToDefaults: ReturnType<typeof useAuthProfile>['resetProfileToDefaults'];
  resetSettingsToDefaults: ReturnType<typeof useAuthProfile>['resetSettingsToDefaults'];
  convexSync: ReturnType<typeof useAuthProfile>['convexSync'];
  tags: Tag[];
  setTags: React.Dispatch<React.SetStateAction<Tag[]>>;
  setActiveTagId: (id: string | null) => void;
  sessions: CompletedSession[];
  setSessions: React.Dispatch<React.SetStateAction<CompletedSession[]>>;
  coffeeCups: CoffeeCup[];
  setCoffeeCups: React.Dispatch<React.SetStateAction<CoffeeCup[]>>;
  onDataReset?: (scope: 'sessions-only' | 'factory-reset') => void;
}

export function useBackupAndMigration({
  isAuthenticated,
  isExpectingCloudSession = false,
  isCloudUserHydrating = false,
  isCloudWriteBlocked = false,
  profile,
  settings,
  resetProfileToDefaults,
  resetSettingsToDefaults,
  convexSync,
  tags,
  setTags,
  setActiveTagId,
  sessions,
  setSessions,
  coffeeCups,
  setCoffeeCups,
  onDataReset,
}: UseBackupAndMigrationParams) {
  const { isConvexConfigured, mutations: convexMutations } = convexSync;
  const isCloudMode = isConvexConfigured && isAuthenticated;
  const isExpectingCloudSessionRef = useRef<boolean>(isExpectingCloudSession);
  isExpectingCloudSessionRef.current = isExpectingCloudSession;
  const isCloudWriteBlockedRef = useRef<boolean>(isCloudWriteBlocked || isCloudUserHydrating);
  isCloudWriteBlockedRef.current = isCloudWriteBlocked || isCloudUserHydrating;

  const exportBackup = useCallback((): BackupData => {
    const sortedSessions = [...sessions].sort(
      (a, b) => new Date(a.completedAt).getTime() - new Date(b.completedAt).getTime()
    );
    const sortedCoffee = [...coffeeCups].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
    return {
      version: '3.1.0',
      exportedAt: new Date().toISOString(),
      profile: sanitizeProfileForExport(profile),
      tags,
      sessions: sortedSessions,
      coffeeCups: sortedCoffee,
      settings,
    };
  }, [sessions, coffeeCups, profile, tags, settings]);

  const resetAllData = useCallback(
    async (scope: 'sessions-only' | 'factory-reset'): Promise<void> => {
      if (
        isCloudWriteBlockedRef.current ||
        (!isCloudMode && isExpectingCloudSessionRef.current)
      ) {
        throw new Error('Cloud session is still syncing. Please try again in a moment.');
      }

      await sessionRepository.clear();
      await coffeeRepository.clear();
      await telemetryTracker.clearAll();
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.removeItem(LAST_DAY_RESET_STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors
      }
      setSessions([]);
      setCoffeeCups([]);

      if (scope === 'factory-reset') {
        clearCloudSnapshot();
        const defaultTags = await tagRepository.resetToDefaults();
        await resetSettingsToDefaults();
        await resetProfileToDefaults();

        setTags(defaultTags);
        setActiveTagId(defaultTags[0]?.id || null);
      }

      onDataReset?.(scope);

      if (isCloudMode) {
        await convexMutations.clearSessions({});
        await convexMutations.clearCoffee({});
        if (convexMutations.clearTelemetry) {
          await convexMutations.clearTelemetry({});
        }
        if (scope === 'factory-reset') {
          await convexMutations.resetTags({});
        }
      }
    },
    [
      isCloudMode,
      convexMutations,
      resetSettingsToDefaults,
      resetProfileToDefaults,
      setActiveTagId,
      setSessions,
      setCoffeeCups,
      setTags,
      onDataReset,
    ]
  );

  return {
    exportBackup,
    resetAllData,
  };
}
