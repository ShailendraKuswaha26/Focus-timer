import React, { useState } from 'react';
import { useAuthProfile } from '../../context/AuthProfileContext';
import { useData } from '../../context/DataContext';
import { ProfileSummaryCard } from './ProfileSummaryCard';
import { CloudSyncCard } from './CloudSyncCard';
import { DataManagementCard } from './DataManagementCard';
import { DangerZoneCard } from './DangerZoneCard';

export const ProfileView: React.FC = () => {
  const {
    profile,
    updateProfile,
    auth,
    isAuthenticated,
    isLoggingOut,
    isExpectingCloudSession,
    isCloudUserHydrating,
    isCloudWriteBlocked,
    cloudSnapshot,
    convexSync,
    loginWithGoogle,
    logout,
    syncWithCloud,
  } = useAuthProfile();
  const {
    sessions,
    tags,
    coffeeCups,
    exportBackup,
    resetAllData,
  } = useData();

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const hasCachedCloudProfile = isExpectingCloudSession && Boolean(cloudSnapshot?.profile);
  const isProfileSkeleton = isCloudWriteBlocked && !hasCachedCloudProfile;
  const isTagsSkeleton = isCloudWriteBlocked && !cloudSnapshot?.tags;

  const isCloudSessionsPending =
    isExpectingCloudSession &&
    isAuthenticated &&
    convexSync.convexSessions === undefined;
  const isCloudCoffeePending =
    isExpectingCloudSession &&
    isAuthenticated &&
    convexSync.convexCoffee === undefined;

  const isSessionsLoading = isCloudWriteBlocked || isCloudSessionsPending;
  const isCoffeeLoading = isCloudWriteBlocked || isCloudCoffeePending;
  const isHistoryLoading = isSessionsLoading || isCoffeeLoading;
  const isOfflineHistoryUnavailable =
    (isCloudWriteBlocked || isCloudSessionsPending || isCloudCoffeePending) &&
    !convexSync.isConvexConnected;

  return (
    <div className="w-full max-w-3xl mx-auto py-6 px-4 flex flex-col gap-6">
      <div>
        <h2 className="text-2xl font-bold text-md-on-surface">Profile</h2>
      </div>

      <ProfileSummaryCard
        profile={profile}
        updateProfile={updateProfile}
        sessions={sessions}
        tags={tags}
        isAuthenticated={isAuthenticated}
        hasCachedCloudProfile={hasCachedCloudProfile}
        isHydrating={isCloudWriteBlocked}
        isProfileSkeleton={isProfileSkeleton}
        isTagsSkeleton={isTagsSkeleton}
        isSessionsLoading={isSessionsLoading}
        isOfflineUnavailable={isOfflineHistoryUnavailable}
        userEmail={auth.user?.email || profile.email}
      />

      <CloudSyncCard
        auth={{ ...auth, isAuthenticated }}
        isLoggingOut={isLoggingOut}
        isHydrating={isCloudUserHydrating}
        isExpectingCloudSession={isExpectingCloudSession}
        isOfflineUnavailable={isOfflineHistoryUnavailable}
        loginWithGoogle={loginWithGoogle}
        logout={logout}
        syncWithCloud={syncWithCloud}
      />

      <DataManagementCard
        exportBackup={exportBackup}
        statusMessage={statusMessage}
        errorMessage={errorMessage}
        isDisabled={isHistoryLoading}
        isOfflineUnavailable={isOfflineHistoryUnavailable}
      />

      <DangerZoneCard
        sessions={sessions}
        tags={tags}
        coffeeCups={coffeeCups}
        profile={profile}
        isAuthenticated={isAuthenticated}
        isHydrating={isCloudWriteBlocked}
        isHistoryLoading={isHistoryLoading}
        isOfflineUnavailable={isOfflineHistoryUnavailable}
        resetAllData={resetAllData}
        onStatusMessage={setStatusMessage}
        onErrorMessage={setErrorMessage}
      />
    </div>
  );
};
