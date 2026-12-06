// @vitest-environment node
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  OPTIMISTIC_CUP_ID_PREFIX,
  applyOptimisticAddCup,
  applyOptimisticRemoveCup,
} from '../src/services/convex/coffeeOptimistic';
import type { CoffeeCup } from '../src/types/coffee';
import { createRetryableLazyView } from '../src/components/ui/ViewErrorBoundary';
import {
  scheduleIdleWork,
  shouldPrefetchInBackground,
} from '../src/utils/idleScheduler';
import { computeLazySyncLoadFlags } from '../src/context/AuthProfileContext';

describe('Coffee optimistic update helpers', () => {
  const existing: CoffeeCup[] = [
    {
      id: 'cup-1',
      date: '2026-12-05',
      tagId: 'work',
      createdAt: '2026-12-05T08:00:00.000Z',
    },
    {
      id: 'cup-2',
      date: '2026-12-05',
      tagId: null,
      createdAt: '2026-12-05T10:00:00.000Z',
    },
  ];

  it('appends an optimistic cup in chronological order with a deterministic ID without mutating input', () => {
    const args = {
      date: '2026-12-05',
      tagId: 'study',
      createdAt: '2026-12-05T09:00:00.000Z',
    };
    const next1 = applyOptimisticAddCup(existing, args);
    const next2 = applyOptimisticAddCup(existing, args);

    expect(next1).not.toBeNull();
    expect(existing).toHaveLength(2);
    expect(next1![1].id.startsWith(OPTIMISTIC_CUP_ID_PREFIX)).toBe(true);
    // Replaying the same optimistic mutation produces the exact same ID
    expect(next2).toEqual(next1);
    expect(next1!.map((c) => c.createdAt)).toEqual([
      '2026-12-05T08:00:00.000Z',
      '2026-12-05T09:00:00.000Z',
      '2026-12-05T10:00:00.000Z',
    ]);

    // Same-millisecond rapid adds still get distinct deterministic IDs
    const rapidSecond = applyOptimisticAddCup(next1, args)!;
    expect(rapidSecond).toHaveLength(4);
    expect(new Set(rapidSecond.map((c) => c.id)).size).toBe(4);
  });

  it('returns null when the query is not yet loaded or daily cap (50) is reached', () => {
    expect(
      applyOptimisticAddCup(undefined, { date: '2026-12-05' })
    ).toBeNull();
    expect(
      applyOptimisticAddCup(null, { date: '2026-12-05' })
    ).toBeNull();

    const fiftyCups: CoffeeCup[] = Array.from({ length: 50 }, (_, i) => ({
      id: `cup-${i}`,
      date: '2026-12-05',
      tagId: null,
      createdAt: `2026-12-05T08:${String(i).padStart(2, '0')}:00.000Z`,
    }));

    expect(
      applyOptimisticAddCup(fiftyCups, { date: '2026-12-05' })
    ).toBeNull();
  });

  it('removes a freshly-added optimistic cup on replay and after addCup settles to a server ID, while ignoring unknown real IDs', () => {
    const addArgs = {
      date: '2026-12-05',
      tagId: 'work',
      createdAt: '2026-12-05T11:00:00.000Z',
    };
    const withOptimistic = applyOptimisticAddCup(existing, addArgs)!;
    const optimisticCupId = withOptimistic[withOptimistic.length - 1].id;

    // 1. Replay addCup -> removeCup with captured optimistic ID
    const replayedAdd = applyOptimisticAddCup(existing, addArgs)!;
    const afterRemove = applyOptimisticRemoveCup(replayedAdd, {
      id: optimisticCupId,
      date: '2026-12-05',
      tagId: 'work',
    });
    expect(afterRemove!.map((c) => c.id)).toEqual(['cup-1', 'cup-2']);

    // 2. addCup settles to real server ID before removeCup completes -> no flicker
    const serverSettledList: CoffeeCup[] = [
      ...existing,
      {
        id: 'server-convex-id-123',
        date: '2026-12-05',
        tagId: 'work',
        createdAt: '2026-12-05T11:00:00.000Z',
      },
    ];
    const afterSettledRemove = applyOptimisticRemoveCup(serverSettledList, {
      id: optimisticCupId,
      date: '2026-12-05',
      tagId: 'work',
    });
    expect(afterSettledRemove!.map((c) => c.id)).toEqual(['cup-1', 'cup-2']);

    // 3. Unknown real server ID must never delete a different cup
    expect(
      applyOptimisticRemoveCup(existing, {
        id: 'non-existent-server-id',
        date: '2026-12-05',
        tagId: 'work',
      })
    ).toBeNull();
  });

  it('falls back to latest matching date/tag when no ID is provided', () => {
    const afterRemoveWork = applyOptimisticRemoveCup(existing, {
      date: '2026-12-05',
      tagId: 'work',
    });
    expect(afterRemoveWork!.map((c) => c.id)).toEqual(['cup-2']);

    const afterRemoveUntagged = applyOptimisticRemoveCup(existing, {
      date: '2026-12-05',
      tagId: null,
    });
    expect(afterRemoveUntagged!.map((c) => c.id)).toEqual(['cup-1']);
  });
});

describe('createRetryableLazyView preload()', () => {
  it('deduplicates concurrent and repeat preload calls and recovers cleanly after a failed preload', async () => {
    const Dummy: React.FC = () => null;
    let shouldFail = true;
    const loader = vi.fn(async () => {
      if (shouldFail) {
        throw new Error('Offline');
      }
      return { default: Dummy };
    });

    const view = createRetryableLazyView(loader);

    // Offline prefetch failure is swallowed and does not poison future preloads
    await expect(view.preload()).resolves.toBeUndefined();
    expect(loader).toHaveBeenCalledTimes(1);

    // Subsequent preload succeeds and caches completion
    shouldFail = false;
    await Promise.all([view.preload(), view.preload()]);
    expect(loader).toHaveBeenCalledTimes(2);

    await view.preload();
    expect(loader).toHaveBeenCalledTimes(2);

    // Reset allows preloading again
    view.reset();
    await view.preload();
    expect(loader).toHaveBeenCalledTimes(3);
  });

  it('returns the resolved component directly after preload so Suspense renders synchronously without fallback', async () => {
    const LoadedView: React.FC = () => React.createElement('div', null, 'Loaded view');
    const loader = vi.fn(async () => ({ default: LoadedView }));
    const view = createRetryableLazyView(loader);

    // Before preload finishes, getComponent() returns the lazy wrapper
    expect(view.getComponent()).not.toBe(LoadedView);

    await view.preload();

    // After preload resolves, getComponent() returns the concrete component directly
    const ActiveView = view.getComponent();
    expect(ActiveView).toBe(LoadedView);

    const html = renderToStaticMarkup(
      React.createElement(
        React.Suspense,
        { fallback: React.createElement('div', null, 'Skeleton fallback') },
        React.createElement(ActiveView)
      )
    );
    expect(html).toBe('<div>Loaded view</div>');
    expect(loader).toHaveBeenCalledTimes(1);

    // Reset clears the cached component back to a lazy wrapper
    view.reset();
    expect(view.getComponent()).not.toBe(LoadedView);
  });

  it('shares an in-flight preload promise with React.lazy and ignores stale resolutions after reset', async () => {
    const ViewV1: React.FC = () => React.createElement('div', null, 'v1');
    const ViewV2: React.FC = () => React.createElement('div', null, 'v2');

    let resolveFirst!: (mod: { default: React.FC }) => void;
    const firstPromise = new Promise<{ default: React.FC }>((resolve) => {
      resolveFirst = resolve;
    });

    const loader = vi
      .fn<() => Promise<{ default: React.FC }>>()
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce({ default: ViewV2 });

    const view = createRetryableLazyView(loader);

    // Start preload and immediately trigger React.lazy before it settles
    const preloadPromise = view.preload();
    const lazyComp = view.getComponent() as unknown as {
      _init: (payload: unknown) => React.ComponentType;
      _payload: unknown;
    };
    let thrownPromise: unknown = null;
    try {
      lazyComp._init(lazyComp._payload);
    } catch (thrown) {
      thrownPromise = thrown;
    }
    expect(thrownPromise).toBeInstanceOf(Promise);
    expect(loader).toHaveBeenCalledTimes(1);

    // Reset while firstPromise is still in flight; stale resolution must not repopulate cache
    view.reset();
    resolveFirst({ default: ViewV1 });
    await preloadPromise;
    expect(view.getComponent()).not.toBe(ViewV1);

    // Next preload resolves cleanly to v2
    await view.preload();
    expect(view.getComponent()).toBe(ViewV2);
    expect(loader).toHaveBeenCalledTimes(2);
  });
});

describe('idleScheduler utilities', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('respects Save-Data and slow 2G connections in shouldPrefetchInBackground', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true, effectiveType: '4g' } });
    expect(shouldPrefetchInBackground()).toBe(false);

    vi.stubGlobal('navigator', { connection: { saveData: false, effectiveType: '2g' } });
    expect(shouldPrefetchInBackground()).toBe(false);

    vi.stubGlobal('navigator', { connection: { saveData: false, effectiveType: '4g' } });
    expect(shouldPrefetchInBackground()).toBe(true);
  });

  it('schedules via fallback timer and cancels cleanly before execution', () => {
    vi.useFakeTimers();
    const fn = vi.fn();

    const cancel = scheduleIdleWork(fn, { fallbackDelayMs: 500 });
    vi.advanceTimersByTime(300);
    cancel();
    vi.advanceTimersByTime(500);
    expect(fn).not.toHaveBeenCalled();

    scheduleIdleWork(fn, { fallbackDelayMs: 250 });
    vi.advanceTimersByTime(250);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('computeLazySyncLoadFlags coffee today warm-up', () => {
  it('enables loadCoffeeToday when idle warm-up latches hasRequestedCoffeeToday without triggering full loadCoffee', () => {
    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: 'user:u1',
        currentView: 'timer',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
        hasRequestedCoffeeToday: true,
      })
    ).toEqual({
      needsMigrationHistory: false,
      loadSessions: false,
      loadCoffee: false,
      loadCoffeeToday: true,
      loadVapidPublicKey: false,
    });
  });
});
