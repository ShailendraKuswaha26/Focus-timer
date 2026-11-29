import React, { useState } from 'react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { User, Edit2, Sparkles, CheckCircle2, Target } from 'lucide-react';
import { UserProfile } from '../../types/user';
import { CompletedSession } from '../../types/session';
import { Tag } from '../../types/tag';
import { formatDurationHoursMins } from '../../utils/formatters';
import { toDateKey } from '../../utils/dates';
import { useTodayKey } from '../../hooks/useTodayKey';
import { getEffectiveSessionDate } from '../../utils/stats/focusStats';

const AVATAR_EMOJI_OPTIONS = [
  '🍅', '⚡', '☕', '🚀', '🧠', '🔥', '🎯', '📚', '💻', '🧘', '🌱', '⭐',
  '🦊', '🐱', '🦉', '🐻', '🦁', '🐨', '🐼', '🦄', '🐝', '🐙', '🦖', '🍀',
];

interface ProfileSummaryCardProps {
  profile: UserProfile;
  updateProfile: (updates: Partial<UserProfile>) => Promise<void>;
  sessions: CompletedSession[];
  tags: Tag[];
  isAuthenticated: boolean;
  hasCachedCloudProfile?: boolean;
  isHydrating?: boolean;
  isProfileSkeleton?: boolean;
  isTagsSkeleton?: boolean;
  isSessionsLoading?: boolean;
  isOfflineUnavailable?: boolean;
  userEmail?: string;
}

export const ProfileSummaryCard: React.FC<ProfileSummaryCardProps> = ({
  profile,
  updateProfile,
  sessions,
  tags,
  isAuthenticated,
  hasCachedCloudProfile = false,
  isHydrating = false,
  isProfileSkeleton = false,
  isTagsSkeleton = false,
  isSessionsLoading = false,
  isOfflineUnavailable = false,
  userEmail,
}) => {
  const displayName = profile.displayName || 'Focus Practitioner';
  const dailyGoalMinutes = profile.dailyGoalMinutes || 120;
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editName, setEditName] = useState(displayName);
  const [editEmoji, setEditEmoji] = useState(profile.avatarEmoji);
  const [editGoalInput, setEditGoalInput] = useState(String(dailyGoalMinutes));
  const todayStr = useTodayKey();

  const [initialEditValues, setInitialEditValues] = useState<{
    displayName: string;
    avatarEmoji: string;
    dailyGoalMinutes: number;
  }>({
    displayName,
    avatarEmoji: profile.avatarEmoji,
    dailyGoalMinutes,
  });

  const openEditModal = () => {
    if (isHydrating) return;
    const initialName = profile.displayName || 'Focus Practitioner';
    const initialEmoji = profile.avatarEmoji;
    const initialGoal = profile.dailyGoalMinutes || 120;
    setInitialEditValues({
      displayName: initialName,
      avatarEmoji: initialEmoji,
      dailyGoalMinutes: initialGoal,
    });
    setEditName(initialName);
    setEditEmoji(initialEmoji);
    setEditGoalInput(String(initialGoal));
    setSaveError(null);
    setIsEditingProfile(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isHydrating) return;
    const safeDisplayName = editName.trim().slice(0, 50) || 'Focus Practitioner';
    const safeEmoji = editEmoji.trim().slice(0, 32);
    const parsedMinutes = parseInt(editGoalInput, 10);
    const safeGoal = !Number.isNaN(parsedMinutes)
      ? Math.max(1, Math.min(1440, Math.floor(parsedMinutes)))
      : initialEditValues.dailyGoalMinutes;

    const patch: Partial<UserProfile> = {};
    if (safeDisplayName !== initialEditValues.displayName) {
      patch.displayName = safeDisplayName;
    }
    if (safeEmoji !== initialEditValues.avatarEmoji) {
      patch.avatarEmoji = safeEmoji;
    }
    if (safeGoal !== initialEditValues.dailyGoalMinutes) {
      patch.dailyGoalMinutes = safeGoal;
    }

    setSaveError(null);
    if (Object.keys(patch).length > 0) {
      setIsSaving(true);
      try {
        await updateProfile(patch);
      } catch (err) {
        console.warn('[ProfileSummaryCard] Failed to save profile:', err);
        setSaveError('Failed to save profile changes. Please try again.');
        return;
      } finally {
        setIsSaving(false);
      }
    }
    setIsEditingProfile(false);
  };

  const workSessions = sessions.filter((s) => s.sessionType === 'WORK');

  // Total Focus Time in seconds (Work sessions only)
  const totalFocusSeconds = workSessions.reduce(
    (acc, curr) => acc + Math.max(0, curr.durationSeconds),
    0
  );

  // Today's Focus Time in minutes (local calendar date, matching Statistics exact-midnight attribution)
  const todayFocusSeconds = workSessions
    .filter((s) => {
      const effectiveDate = getEffectiveSessionDate(s.completedAt, s.durationSeconds);
      return effectiveDate ? toDateKey(effectiveDate) === todayStr : false;
    })
    .reduce((acc, curr) => acc + Math.max(0, curr.durationSeconds), 0);
  const todayFocusMinutes = Math.floor(todayFocusSeconds / 60);
  const goalProgressPercent = Math.min(
    100,
    Math.floor((todayFocusSeconds / (dailyGoalMinutes * 60)) * 100)
  );
  const activeTagsCount = tags.filter((t) => !t.isArchived).length;
  const parsedDraftGoal = parseInt(editGoalInput, 10);
  const previewGoalMinutes =
    !Number.isNaN(parsedDraftGoal) && parsedDraftGoal >= 1
      ? Math.min(1440, parsedDraftGoal)
      : dailyGoalMinutes;

  return (
    <>
      <Card variant="filled" className="p-6 bg-md-surface-container-low border border-md-outline-variant/20 flex flex-col gap-5">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 text-center sm:text-left">
          {/* Avatar Icon */}
          <div className="relative group">
            <div className="w-20 h-20 rounded-3xl bg-md-primary/10 border-2 border-md-primary/30 flex items-center justify-center text-3xl shadow-xs select-none overflow-hidden">
              {isProfileSkeleton ? (
                isOfflineUnavailable ? (
                  <User className="w-10 h-10 text-md-outline" aria-hidden="true" />
                ) : (
                  <div
                    className="w-full h-full bg-md-surface-container-highest animate-pulse"
                    aria-hidden="true"
                  />
                )
              ) : profile.avatarEmoji ? (
                profile.avatarEmoji
              ) : (isAuthenticated || hasCachedCloudProfile) && profile.avatarUrl && profile.avatarUrl.startsWith('https://') ? (
                <img
                  src={profile.avatarUrl}
                  alt={displayName}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <User className="w-10 h-10 text-md-primary" />
              )}
            </div>
            <button
              onClick={openEditModal}
              disabled={isHydrating}
              className="absolute -bottom-2 -right-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-md-primary text-md-on-primary hover:bg-[#584192] transition-colors shadow-sm disabled:opacity-50 disabled:pointer-events-none"
              title="Change Avatar & Profile"
              aria-label="Change Avatar & Profile"
            >
              <Edit2 className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 w-full">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex flex-col items-center sm:items-start">
                {isProfileSkeleton ? (
                  isOfflineUnavailable ? (
                    <>
                      <h3 className="text-xl font-bold text-md-on-surface" aria-label="Profile name unavailable offline">
                        —
                      </h3>
                      <span className="text-xs text-md-on-surface-variant mt-0.5">
                        Offline — reconnect to load profile
                      </span>
                    </>
                  ) : (
                    <>
                      <div
                        className="h-6 w-40 rounded-full bg-md-surface-container-highest animate-pulse"
                        aria-label="Loading profile name"
                      />
                      <div
                        className="h-4 w-32 rounded-full bg-md-surface-container-highest animate-pulse mt-1.5"
                        aria-hidden="true"
                      />
                    </>
                  )
                ) : (
                  <>
                    <h3 className="text-xl font-bold text-md-on-surface">
                      {displayName}
                    </h3>
                    {(isAuthenticated || hasCachedCloudProfile) && userEmail ? (
                      <span className="inline-flex items-center gap-1 text-xs text-md-on-surface-variant font-mono mt-0.5">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" /> {userEmail}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-md-primary mt-0.5">
                        <Sparkles className="w-3 h-3" /> Focus Account
                      </span>
                    )}
                  </>
                )}
              </div>

              <Button variant="outlined" size="sm" onClick={openEditModal} disabled={isHydrating}>
                <Edit2 className="w-3.5 h-3.5 mr-1" />
                Edit Profile
              </Button>
            </div>

            {/* Daily Goal Progress Bar with clear Edit Target button */}
            <div className="mt-4 p-3.5 rounded-2xl bg-md-surface-container/70 border border-md-outline-variant/15">
              <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                <span className="flex items-center gap-1.5 text-md-on-surface">
                  <Target className="w-4 h-4 text-md-primary" />
                  Today's Focus Target
                </span>
                <div className="flex items-center gap-2">
                  {isSessionsLoading || isProfileSkeleton ? (
                    isOfflineUnavailable ? (
                      <span
                        className="text-md-on-surface-variant font-mono"
                        aria-label="Focus progress unavailable offline"
                      >
                        —
                      </span>
                    ) : (
                      <span
                        className="inline-block h-4 w-24 rounded-full bg-md-surface-container-highest animate-pulse"
                        aria-label="Syncing focus progress"
                      />
                    )
                  ) : (
                    <span className="text-md-on-surface-variant font-mono">
                      {todayFocusMinutes}m / {dailyGoalMinutes}m ({goalProgressPercent}%)
                    </span>
                  )}
                  <button
                    onClick={openEditModal}
                    disabled={isHydrating}
                    className="min-h-[44px] px-2.5 py-1 text-xs font-bold text-md-primary hover:underline ml-1 rounded-lg bg-md-primary/10 flex items-center disabled:opacity-50 disabled:pointer-events-none"
                  >
                    Edit Goal
                  </button>
                </div>
              </div>

              <div className="w-full h-2.5 rounded-full bg-md-surface-variant overflow-hidden">
                {isSessionsLoading || isProfileSkeleton ? (
                  isOfflineUnavailable ? (
                    <div className="h-full w-0 rounded-full bg-md-surface-container-highest" />
                  ) : (
                    <div className="h-full w-1/3 rounded-full bg-md-surface-container-highest animate-pulse" />
                  )
                ) : (
                  <div
                    className="h-full rounded-full bg-md-primary transition-all duration-500 ease-out"
                    style={{ width: `${goalProgressPercent}%` }}
                  />
                )}
              </div>

              {!isSessionsLoading && !isProfileSkeleton && goalProgressPercent >= 100 && (
                <div className="mt-2 text-xs font-bold text-emerald-600 flex items-center gap-1">
                  🎉 Daily target completed! Great work today.
                </div>
              )}
            </div>

            {/* Lifetime Summary */}
            <div className="grid grid-cols-3 gap-2 text-center mt-3 pt-2 border-t border-md-outline-variant/15 text-xs text-md-on-surface-variant">
              <div>
                <span className="block font-bold text-sm text-md-on-surface">
                  {isSessionsLoading ? (
                    isOfflineUnavailable ? (
                      <span aria-label="Focus time unavailable offline">—</span>
                    ) : (
                      <span
                        className="inline-block h-4 w-12 rounded-full bg-md-surface-container-highest animate-pulse align-middle"
                        aria-label="Syncing focus time"
                      />
                    )
                  ) : (
                    formatDurationHoursMins(totalFocusSeconds)
                  )}
                </span>
                Total Focus Time
              </div>
              <div>
                <span className="block font-bold text-sm text-md-on-surface">
                  {isSessionsLoading ? (
                    isOfflineUnavailable ? (
                      <span aria-label="Pomodoros unavailable offline">—</span>
                    ) : (
                      <span
                        className="inline-block h-4 w-10 rounded-full bg-md-surface-container-highest animate-pulse align-middle"
                        aria-label="Syncing pomodoros completed"
                      />
                    )
                  ) : (
                    workSessions.length
                  )}
                </span>
                Pomodoros Completed
              </div>
              <div>
                <span className="block font-bold text-sm text-md-on-surface">
                  {isTagsSkeleton ? (
                    isOfflineUnavailable ? (
                      <span aria-label="Tags count unavailable offline">—</span>
                    ) : (
                      <span
                        className="inline-block h-4 w-10 rounded-full bg-md-surface-container-highest animate-pulse align-middle"
                        aria-label="Syncing tags count"
                      />
                    )
                  ) : (
                    activeTagsCount
                  )}
                </span>
                Tags Created
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* Edit Profile Modal */}
      <Modal
        isOpen={isEditingProfile}
        onClose={() => {
          if (!isSaving) setIsEditingProfile(false);
        }}
        dismissible={!isSaving}
        title="Edit Profile & Goals"
      >
        <form onSubmit={handleSaveProfile} className="flex flex-col gap-5">
          {saveError && (
            <div className="px-3 py-2 rounded-xl bg-md-error/10 border border-md-error/25 text-xs font-medium text-md-error">
              {saveError}
            </div>
          )}

          <div className="flex flex-col gap-2">
            <label className="text-xs font-semibold text-md-on-surface-variant">
              Display Name
            </label>
            <Input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Your name or handle"
              maxLength={50}
            />
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-xs font-semibold text-md-on-surface-variant">
              Avatar Icon
            </label>
            <div className="grid grid-cols-6 gap-2">
              <button
                type="button"
                onClick={() => setEditEmoji('')}
                className={`p-2.5 rounded-2xl text-xs font-bold border transition-all text-center ${
                  editEmoji === ''
                    ? 'border-md-primary bg-md-primary/10 text-md-primary shadow-xs'
                    : 'border-md-outline-variant/30 hover:bg-md-surface-container'
                }`}
              >
                {profile.avatarUrl ? 'Photo' : 'Default'}
              </button>
              {AVATAR_EMOJI_OPTIONS.map((emoji) => (
                <button
                  type="button"
                  key={emoji}
                  onClick={() => setEditEmoji(emoji)}
                  className={`p-2.5 rounded-2xl text-xl border transition-all text-center ${
                    editEmoji === emoji
                      ? 'border-md-primary bg-md-primary/10 shadow-xs scale-105'
                      : 'border-md-outline-variant/30 hover:bg-md-surface-container'
                  }`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-xs font-semibold text-md-on-surface-variant">
              Daily Focus Target (Minutes)
            </label>
            <Input
              type="number"
              min={1}
              max={1440}
              value={editGoalInput}
              onChange={(e) => setEditGoalInput(e.target.value)}
            />
            <span className="text-[11px] text-md-outline">
              Goal: {(previewGoalMinutes / 60).toFixed(1)} hours per day
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-md-outline-variant/20">
            <Button
              type="button"
              variant="text"
              size="sm"
              disabled={isSaving}
              onClick={() => setIsEditingProfile(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="filled" size="sm" disabled={isSaving || isHydrating}>
              {isSaving ? 'Saving...' : 'Save Profile'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
};
