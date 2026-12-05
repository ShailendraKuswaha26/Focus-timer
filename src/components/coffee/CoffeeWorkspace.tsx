import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Coffee, Plus, Minus } from 'lucide-react';
import { useData } from '../../context/DataContext';
import { useAuthProfile } from '../../context/AuthProfileContext';
import { CoffeeTagSelector } from './CoffeeTagSelector';
import { toDateKey } from '../../utils/dates';
import { getAlphaColor, sanitizeHexColor } from '../../utils/colors';
import { useTodayKey } from '../../hooks/useTodayKey';

export type CoffeeShortcutAction = 'add' | 'remove' | null;

export interface CoffeeShortcutKeyEventLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  target: EventTarget | null;
}

export function resolveCoffeeShortcutAction(
  e: CoffeeShortcutKeyEventLike,
  hasOpenOverlay: boolean
): CoffeeShortcutAction {
  if (e.metaKey || e.ctrlKey || e.altKey) {
    return null;
  }

  const target = e.target as Partial<HTMLElement> | null;
  const tagName = typeof target?.tagName === 'string' ? target.tagName.toUpperCase() : '';
  if (
    target &&
    (['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName) || Boolean(target.isContentEditable))
  ) {
    return null;
  }

  if (hasOpenOverlay) {
    return null;
  }

  if (e.key === '+' || e.key === '=') {
    return 'add';
  }
  if (e.key === '-') {
    return 'remove';
  }

  return null;
}

export const CoffeeWorkspace: React.FC = () => {
  const { todayCoffeeCups, addCoffeeCup, removeCoffeeCup, activeTags, tags, activeTagId } = useData();
  const {
    isAuthenticated,
    isExpectingCloudSession,
    isCloudUserHydrating,
    isCloudWriteBlocked,
    cloudSnapshot,
    convexSync,
  } = useAuthProfile();
  const [selectedTagId, setSelectedTagId] = useState<string | null>(activeTagId);

  const hasCloudCoffeeForToday =
    Array.isArray(convexSync.convexCoffee) ||
    Array.isArray(convexSync.convexCoffeeToday);
  const isCoffeeCountLoading =
    isCloudUserHydrating ||
    (isExpectingCloudSession &&
      isAuthenticated &&
      !hasCloudCoffeeForToday &&
      convexSync.isConvexConnected);
  const isCoffeeActionsDisabled = isCloudWriteBlocked || isCoffeeCountLoading;
  const isCoffeeTagSkeleton = isCloudUserHydrating && !cloudSnapshot?.tags;

  // Mimic the timer's tag selector: coffee tag observes the timer tag, but not vice versa
  useEffect(() => {
    setSelectedTagId(activeTagId);
  }, [activeTagId]);

  // If the currently selected coffee tag is archived or deleted, fallback to the timer's active tag
  useEffect(() => {
    if (selectedTagId && activeTags.length > 0 && !activeTags.some((t) => t.id === selectedTagId)) {
      setSelectedTagId(activeTagId);
    }
  }, [activeTags, selectedTagId, activeTagId]);

  const todayKey = useTodayKey();

  // Filter cups for today and sort chronologically ascending
  const cupsForDate = useMemo(() => {
    return todayCoffeeCups
      .filter((c) => c.date === todayKey)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [todayCoffeeCups, todayKey]);

  const totalCount = cupsForDate.length;

  const currentTag = activeTags.find((t) => t.id === selectedTagId);
  const currentTagColor = currentTag ? currentTag.color : '#8D6E63';
  const currentTagName = currentTag ? currentTag.name : 'No Tag';

  // Compute breakdown of cups by tag for this date
  const tagBreakdown = useMemo(() => {
    const counts = new Map<string | null, number>();
    cupsForDate.forEach((c) => {
      const tid = c.tagId || null;
      counts.set(tid, (counts.get(tid) || 0) + 1);
    });

    const list: { tagId: string | null; name: string; color: string; count: number }[] = [];
    counts.forEach((count, tid) => {
      if (tid === null) {
        list.push({ tagId: null, name: 'No Tag', color: '#8D6E63', count });
      } else {
        const found = tags.find((t) => t.id === tid);
        list.push({
          tagId: tid,
          name: found ? found.name : 'Unknown Tag',
          color: found ? found.color : '#9E9E9E',
          count,
        });
      }
    });

    return list.sort((a, b) => b.count - a.count);
  }, [cupsForDate, tags]);

  const handleAdd = useCallback(async () => {
    if (isCoffeeActionsDisabled) return;
    try {
      await addCoffeeCup(selectedTagId, toDateKey(new Date()));
    } catch (err) {
      console.warn('Failed to add coffee cup:', err);
    }
  }, [isCoffeeActionsDisabled, addCoffeeCup, selectedTagId]);

  // Find cups logged for today matching the currently selected tag (or untagged if selectedTagId is null)
  const cupsOfSelectedTag = useMemo(() => {
    return cupsForDate.filter((c) => (selectedTagId ? c.tagId === selectedTagId : !c.tagId));
  }, [cupsForDate, selectedTagId]);

  const canRemove = !isCoffeeActionsDisabled && cupsOfSelectedTag.length > 0;

  const handleRemove = useCallback(async () => {
    if (!canRemove) return;

    const targetCup = cupsOfSelectedTag[cupsOfSelectedTag.length - 1];
    if (!targetCup) return;

    try {
      await removeCoffeeCup(todayKey, targetCup.tagId, targetCup.id);
    } catch (err) {
      console.warn('Failed to remove coffee cup:', err);
    }
  }, [canRemove, cupsOfSelectedTag, removeCoffeeCup, todayKey]);

  // Keyboard shortcut listener (+ / = to add cup, - to remove cup)
  useEffect(() => {
    if (isCoffeeActionsDisabled) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const hasOpenOverlay = Boolean(
        document.querySelector('[role="dialog"], [role="listbox"]')
      );
      const action = resolveCoffeeShortcutAction(e, hasOpenOverlay);
      if (action === 'add') {
        e.preventDefault();
        handleAdd();
      } else if (action === 'remove') {
        e.preventDefault();
        handleRemove();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCoffeeActionsDisabled, handleAdd, handleRemove]);

  return (
    <div className="w-full max-w-xl mx-auto flex flex-col items-center justify-center py-6 px-4">
      {/* 1. Top Tag Selector for Next Cup */}
      <div className="w-full flex flex-col items-center mb-6">
        <CoffeeTagSelector
          selectedTagId={selectedTagId}
          onSelectTagId={setSelectedTagId}
          isSkeleton={isCoffeeTagSkeleton}
          disabled={isCoffeeActionsDisabled}
        />
      </div>

      {/* 2. Central Coffee Hero Circle (Permanent Coffee Theme - does not change to tag color) */}
      <div className="relative flex flex-col items-center justify-center my-2 select-none">
        <div className="relative w-72 h-72 md:w-80 md:h-80 flex items-center justify-center">
          {/* Subtle Neutral Coffee Outer Track Ring */}
          <div className="w-full h-full rounded-full border-[10px] border-[#795548]/25 bg-[#795548]/05 flex items-center justify-center transition-all duration-300 shadow-sm">
            {/* Center Content Stack */}
            <div className="flex flex-col items-center justify-center text-center px-4">
              {/* Coffee Icon */}
              <div className="w-14 h-14 rounded-2xl bg-[#795548]/15 text-[#795548] flex items-center justify-center mb-1.5 shadow-xs">
                <Coffee className="w-7 h-7" />
              </div>

              {/* Total Cups Number */}
              {isCoffeeCountLoading ? (
                <div
                  className="h-16 md:h-[72px] w-16 my-1 rounded-2xl bg-md-surface-container-highest animate-pulse"
                  aria-label="Loading coffee count"
                />
              ) : (
                <div className="text-6xl md:text-7xl font-extrabold text-md-on-surface tracking-tighter tabular-nums font-mono drop-shadow-xs">
                  {totalCount}
                </div>
              )}

              <div className="text-xs font-bold text-md-on-surface-variant mt-0.5 uppercase tracking-wider">
                {isCoffeeCountLoading ? 'Syncing...' : totalCount === 1 ? 'Cup Total' : 'Cups Total'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Controls (Minus and Plus Buttons centered on the midpoint between them) */}
      <div className="flex items-center justify-center gap-6 mt-4 mb-2">
        {/* Left: Minus Button in matching 80px slot so gap midpoint is dead center */}
        <div className="w-20 flex items-center justify-end">
          <button
            onClick={handleRemove}
            disabled={!canRemove}
            title={
              isCoffeeActionsDisabled
                ? 'Syncing cloud data...'
                : !canRemove
                ? selectedTagId
                  ? `No cups logged with tag "${currentTagName}" to remove`
                  : 'No untagged cups to remove'
                : `Remove cup (${currentTagName})`
            }
            className={`flex items-center justify-center w-16 h-16 md:w-14 md:h-14 rounded-full transition-all duration-200 active:scale-95 shadow-xs ${
              !canRemove
                ? 'bg-md-surface-container text-md-outline/40 cursor-not-allowed opacity-50'
                : 'bg-md-surface-container-high hover:bg-md-surface-container-highest text-md-on-surface-variant hover:text-md-on-surface'
            }`}
            aria-label={
              isCoffeeActionsDisabled
                ? 'Syncing cloud data...'
                : !canRemove
                ? 'No cups available to remove for the selected tag'
                : `Remove cup of coffee (${currentTagName})`
            }
          >
            <Minus className="w-7 h-7 md:w-6 md:h-6" />
          </button>
        </div>

        {/* Add Button (Hero FAB showing next cup tag indicator) */}
        <button
          onClick={handleAdd}
          disabled={isCoffeeActionsDisabled}
          className={`flex items-center justify-center w-20 h-20 rounded-full text-white shadow-elevation-2 hover:shadow-elevation-3 transition-all duration-200 active:scale-95 group relative shrink-0 ${
            isCoffeeActionsDisabled ? 'opacity-50 cursor-not-allowed pointer-events-none' : ''
          }`}
          style={{ backgroundColor: sanitizeHexColor(currentTagColor, '#8D6E63') }}
          aria-label={
            isCoffeeActionsDisabled
              ? 'Syncing cloud data...'
              : `Add cup of coffee with tag ${currentTagName}`
          }
          title={isCoffeeActionsDisabled ? 'Syncing cloud data...' : `Add cup (${currentTagName})`}
        >
          <Plus className="w-9 h-9 stroke-[2.5]" />
        </button>
      </div>

      {/* Helper Cue directly below plus/minus buttons */}
      <div className="text-[11px] text-md-outline mb-4 select-none text-center">
        Tap <kbd className="font-mono px-1 py-0.5 rounded bg-md-surface-container border border-md-outline-variant/30 text-md-on-surface">+</kbd> (or press <kbd className="font-mono px-1 py-0.5 rounded bg-md-surface-container border border-md-outline-variant/30 text-md-on-surface">+</kbd>) to log a cup with{' '}
        {isCoffeeTagSkeleton ? (
          <span
            className="inline-block h-3 w-16 rounded-full bg-md-surface-container-highest animate-pulse align-middle"
            aria-label="Loading tag"
          />
        ) : (
          <span className="font-bold text-md-on-surface">{currentTagName}</span>
        )}
      </div>

      {/* 4. Visual Cup Tray (Uniform cups logged today - click any cup to select its tag) */}
      {totalCount > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-2 md:gap-1.5 max-w-sm mb-4 px-3 py-2 md:px-2 md:py-1.5 rounded-2xl bg-md-surface-container-low border border-md-outline-variant/20 shadow-xs">
          {cupsForDate.map((cup, idx) => {
            const cupTag = tags.find((t) => t.id === cup.tagId);
            const cupColor = cupTag ? cupTag.color : '#8D6E63';
            const cupName = cupTag ? cupTag.name : 'No Tag';

            return (
              <button
                key={cup.id}
                type="button"
                disabled={isCoffeeActionsDisabled}
                onClick={() => {
                  if (isCoffeeActionsDisabled) return;
                  setSelectedTagId(cup.tagId ?? null);
                }}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-md-primary rounded-xl group disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none"
                title={`Cup #${idx + 1}: ${cupName} (Click to select this tag)`}
                aria-label={`Select tag ${cupName} from Cup #${idx + 1}`}
              >
                <span
                  className="flex items-center justify-center w-8 h-8 rounded-xl transition-all duration-150 active:scale-95 [@media(hover:hover)]:group-hover:scale-110 [@media(hover:hover)]:group-hover:ring-1 [@media(hover:hover)]:group-hover:ring-md-outline/30"
                  style={{ backgroundColor: getAlphaColor(cupColor, '25') }}
                >
                  <Coffee className="w-4.5 h-4.5" style={{ color: sanitizeHexColor(cupColor) }} />
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* 5. Tag Breakdown Chips for Today */}
      <div className="w-full flex flex-col items-center mb-2">
        {tagBreakdown.length > 0 ? (
          <div className="flex flex-wrap items-center justify-center gap-2 max-w-md">
            {tagBreakdown.map((item) => {
              const isSelected = selectedTagId === item.tagId;
              return (
                <button
                  key={item.tagId ?? 'untagged'}
                  type="button"
                  disabled={isCoffeeActionsDisabled}
                  onClick={() => {
                    if (isCoffeeActionsDisabled) return;
                    setSelectedTagId(item.tagId);
                  }}
                  className={`flex items-center gap-2 md:gap-1.5 min-h-[40px] md:min-h-0 px-3.5 py-1.5 md:px-2.5 md:py-1 rounded-full text-xs font-semibold transition-all border disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none ${
                    isSelected
                      ? 'border-md-primary bg-md-primary/10 shadow-xs'
                      : 'border-md-outline-variant/30 bg-md-surface-container hover:bg-md-surface-container-high'
                  }`}
                  title={`Click to set next cup tag to ${item.name}`}
                >
                  <span
                    className="w-2.5 h-2.5 md:w-2 md:h-2 rounded-full shrink-0"
                    style={{ backgroundColor: sanitizeHexColor(item.color) }}
                  />
                  <span className="text-md-on-surface">{item.name}:</span>
                  <span className="font-bold text-md-on-surface">{item.count}</span>
                </button>
              );
            })}
          </div>
        ) : isCoffeeCountLoading ? null : (
          <span className="text-xs text-md-outline">
            No coffee logged for this day yet.
          </span>
        )}
      </div>
    </div>
  );
};
