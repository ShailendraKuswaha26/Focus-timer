import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import {
  DEV_CONVEX_URL,
  PROD_CONVEX_URL,
  isConfiguredConvexUrl,
  resolveConvexPreconnectOrigin,
  resolveConvexUrl,
} from '../src/services/convex/convexOrigin';
import { resolveCoffeeShortcutAction } from '../src/components/coffee/CoffeeWorkspace';
import {
  computeCloudWriteBlocked,
  computeLazySyncLoadFlags,
} from '../src/context/AuthProfileContext';
import {
  canCommitSyncGate,
  executeSyncGateAttempt,
  type SyncGateAuthState,
} from '../src/hooks/data/useCloudMigration';
import { createRetryableLazyView } from '../src/components/ui/ViewErrorBoundary';
import { CloudSyncCard } from '../src/components/profile/CloudSyncCard';
import { ProfileSummaryCard } from '../src/components/profile/ProfileSummaryCard';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Convex preconnect & URL resolution', () => {
  it('resolves default prod and dev origins when env vars are unset', () => {
    expect(resolveConvexPreconnectOrigin('production', {})).toBe(PROD_CONVEX_URL);
    expect(resolveConvexPreconnectOrigin('development', {})).toBe(DEV_CONVEX_URL);
  });

  it('prefers explicit env vars and strips paths/whitespace to origin', () => {
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_PROD_URL: '  https://custom-prod.convex.cloud:8443/api/v1?foo=bar  ',
      })
    ).toBe('https://custom-prod.convex.cloud:8443');

    expect(
      resolveConvexPreconnectOrigin('development', {
        VITE_CONVEX_DEV_URL: 'http://localhost:3210/custom/path',
      })
    ).toBe('http://localhost:3210');

    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_URL: 'https://shared-deployment.convex.cloud/extra',
      })
    ).toBe('https://shared-deployment.convex.cloud');
  });

  it('excludes cross-environment URLs (case-insensitive) when falling back to VITE_CONVEX_URL', () => {
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_URL: DEV_CONVEX_URL,
      })
    ).toBe(PROD_CONVEX_URL);

    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_URL: 'https://AGILE-SEAHORSE-756.eu-west-1.convex.cloud',
      })
    ).toBe(PROD_CONVEX_URL);

    expect(
      resolveConvexPreconnectOrigin('development', {
        VITE_CONVEX_URL: PROD_CONVEX_URL,
      })
    ).toBe(DEV_CONVEX_URL);

    expect(
      resolveConvexPreconnectOrigin('development', {
        VITE_CONVEX_URL: 'https://ACROBATIC-OYSTER-97.convex.cloud',
      })
    ).toBe(DEV_CONVEX_URL);
  });

  it('routes production preview builds (VITE_APP_ENV=preview) to dev Convex origin', () => {
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_APP_ENV: 'preview',
      })
    ).toBe(DEV_CONVEX_URL);

    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_APP_ENV: ' PREVIEW ',
      })
    ).toBe(DEV_CONVEX_URL);
  });

  it('rejects whitespace-only and case-variant placeholder URLs in isConfiguredConvexUrl', () => {
    expect(isConfiguredConvexUrl('   ')).toBe(false);
    expect(isConfiguredConvexUrl('https://DUMMY.convex.cloud')).toBe(false);
    expect(isConfiguredConvexUrl('https://Proud-Otter-123.convex.cloud')).toBe(false);
    expect(isConfiguredConvexUrl('  https://valid.convex.cloud  ')).toBe(true);
  });

  it('returns null for dummy/placeholder, malformed, or non-HTTP URLs', () => {
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_PROD_URL: 'https://dummy.convex.cloud',
      })
    ).toBeNull();
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_PROD_URL: 'https://DUMMY.convex.cloud',
      })
    ).toBeNull();
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_PROD_URL: 'https://proud-otter-123.convex.cloud',
      })
    ).toBeNull();
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_PROD_URL: 'https://Proud-Otter-123.convex.cloud',
      })
    ).toBeNull();
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_PROD_URL: 'not-a-valid-url',
      })
    ).toBeNull();
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_PROD_URL: 'javascript:alert(1)',
      })
    ).toBeNull();
    expect(
      resolveConvexPreconnectOrigin('production', {
        VITE_CONVEX_PROD_URL: 'wss://acrobatic-oyster-97.convex.cloud',
      })
    ).toBeNull();
  });

  it('honors windowOverride when resolving client URL', () => {
    expect(
      resolveConvexUrl(true, {}, 'https://override.convex.cloud')
    ).toBe('https://override.convex.cloud');
  });
});

describe('resolveCoffeeShortcutAction', () => {
  it('maps +, =, and - keys to add/remove actions', () => {
    expect(resolveCoffeeShortcutAction({ key: '+', target: null }, false)).toBe('add');
    expect(resolveCoffeeShortcutAction({ key: '=', target: null }, false)).toBe('add');
    expect(resolveCoffeeShortcutAction({ key: '-', target: null }, false)).toBe('remove');
    expect(resolveCoffeeShortcutAction({ key: 'a', target: null }, false)).toBeNull();
  });

  it('ignores shortcuts with modifier keys or open overlays', () => {
    expect(
      resolveCoffeeShortcutAction({ key: '+', metaKey: true, target: null }, false)
    ).toBeNull();
    expect(
      resolveCoffeeShortcutAction({ key: '+', ctrlKey: true, target: null }, false)
    ).toBeNull();
    expect(
      resolveCoffeeShortcutAction({ key: '-', altKey: true, target: null }, false)
    ).toBeNull();
    expect(
      resolveCoffeeShortcutAction({ key: '+', target: null }, true)
    ).toBeNull();
  });

  it('ignores shortcuts when focus is inside editable form elements', () => {
    expect(
      resolveCoffeeShortcutAction(
        { key: '+', target: { tagName: 'input' } as unknown as EventTarget },
        false
      )
    ).toBeNull();
    expect(
      resolveCoffeeShortcutAction(
        { key: '-', target: { tagName: 'TEXTAREA' } as unknown as EventTarget },
        false
      )
    ).toBeNull();
    expect(
      resolveCoffeeShortcutAction(
        { key: '+', target: { tagName: 'SELECT' } as unknown as EventTarget },
        false
      )
    ).toBeNull();
    expect(
      resolveCoffeeShortcutAction(
        { key: '+', target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget },
        false
      )
    ).toBeNull();
  });
});

describe('Lazy sync & cloud write-block guard helpers', () => {
  it('skips history and VAPID queries on timer view for returning cloud users with notifications off', () => {
    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: 'user:u1',
        currentView: 'timer',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
        hasRequestedCoffeeToday: false,
        hasRequestedVapidKey: false,
        notificationsEnabled: false,
      })
    ).toEqual({
      needsMigrationHistory: false,
      loadSessions: false,
      loadCoffee: false,
      loadCoffeeToday: false,
      loadVapidPublicKey: false,
    });
  });

  it('loads only the required history queries per secondary view', () => {
    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: 'user:u1',
        currentView: 'coffee',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
      })
    ).toEqual({
      needsMigrationHistory: false,
      loadSessions: false,
      loadCoffee: false,
      loadCoffeeToday: true,
      loadVapidPublicKey: false,
    });

    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: 'user:u1',
        currentView: 'tags',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
      })
    ).toEqual({
      needsMigrationHistory: false,
      loadSessions: true,
      loadCoffee: false,
      loadCoffeeToday: false,
      loadVapidPublicKey: false,
    });

    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: 'user:u1',
        currentView: 'profile',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
      })
    ).toEqual({
      needsMigrationHistory: false,
      loadSessions: true,
      loadCoffee: true,
      loadCoffeeToday: false,
      loadVapidPublicKey: false,
    });
  });

  it('loads both history queries immediately on timer view when guest migration is needed', () => {
    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: 'guest',
        currentView: 'timer',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
      })
    ).toEqual({
      needsMigrationHistory: true,
      loadSessions: true,
      loadCoffee: true,
      loadCoffeeToday: false,
      loadVapidPublicKey: false,
    });

    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: null,
        currentView: 'timer',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
      })
    ).toEqual({
      needsMigrationHistory: true,
      loadSessions: true,
      loadCoffee: true,
      loadCoffeeToday: false,
      loadVapidPublicKey: false,
    });
  });

  it('enables loadVapidPublicKey when notifications are on or Settings is visited, stays latched after leaving Settings, and resets on sign-out', () => {
    // Enabled immediately on timer view when notifications are enabled
    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: 'user:u1',
        currentView: 'timer',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
        hasRequestedVapidKey: false,
        notificationsEnabled: true,
      }).loadVapidPublicKey
    ).toBe(true);

    // Enabled when visiting Settings even if notifications are off
    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: 'user:u1',
        currentView: 'settings',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
        hasRequestedVapidKey: false,
        notificationsEnabled: false,
      }).loadVapidPublicKey
    ).toBe(true);

    // Stays latched after leaving Settings back to timer view
    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: true,
        localOwner: 'user:u1',
        currentView: 'timer',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
        hasRequestedVapidKey: true,
        notificationsEnabled: false,
      }).loadVapidPublicKey
    ).toBe(true);

    // Resets to false after sign-out clears hasRequestedVapidKey
    expect(
      computeLazySyncLoadFlags({
        isAuthenticated: false,
        localOwner: null,
        currentView: 'timer',
        hasRequestedSessions: false,
        hasRequestedCoffee: false,
        hasRequestedVapidKey: false,
        notificationsEnabled: false,
      }).loadVapidPublicKey
    ).toBe(false);
  });

  it('keeps writes blocked after hydration timeout when auth or cloud user doc is unresolved', () => {
    expect(
      computeCloudWriteBlocked({
        isCloudUserHydrating: false,
        isExpectingCloudSession: true,
        isAuthenticated: false,
        hasCloudUserResolved: false,
      })
    ).toBe(true);

    expect(
      computeCloudWriteBlocked({
        isCloudUserHydrating: false,
        isExpectingCloudSession: true,
        isAuthenticated: true,
        hasCloudUserResolved: false,
      })
    ).toBe(true);

    expect(
      computeCloudWriteBlocked({
        isCloudUserHydrating: true,
        isExpectingCloudSession: true,
        isAuthenticated: true,
        hasCloudUserResolved: false,
      })
    ).toBe(true);

    expect(
      computeCloudWriteBlocked({
        isCloudUserHydrating: false,
        isExpectingCloudSession: true,
        isAuthenticated: true,
        hasCloudUserResolved: true,
      })
    ).toBe(false);

    expect(
      computeCloudWriteBlocked({
        isCloudUserHydrating: false,
        isExpectingCloudSession: false,
        isAuthenticated: false,
        hasCloudUserResolved: false,
      })
    ).toBe(false);
  });
});

describe('useCloudMigration sync-gate resilience', () => {
  it('commits syncedUserId and clears reconciling lock even when reactive queries update mid-migration', async () => {
    const activeAttemptTokenRef = { current: null as number | null };
    const reconcilingUserIdRef = { current: null as string | null };
    const completedUserIdRef = { current: null as string | null };
    let authState: SyncGateAuthState = {
      isMounted: true,
      isAuthenticated: true,
      isConvexConfigured: true,
      currentConvexUserId: 'user-123',
      authEpoch: 1,
    };
    const onCommitted = vi.fn();

    const result = await executeSyncGateAttempt({
      userId: 'user-123',
      authEpoch: 1,
      attemptToken: 1,
      activeAttemptTokenRef,
      reconcilingUserIdRef,
      completedUserIdRef,
      getAuthState: () => authState,
      runWork: async () => {
        expect(reconcilingUserIdRef.current).toBe('user-123');
        expect(activeAttemptTokenRef.current).toBe(1);
        // Simulate reactive convexUser / convexSessions / convexCoffee updates mid-flight
        authState = { ...authState };
        await Promise.resolve();
      },
      onCommitted,
    });

    expect(result).toEqual({ committed: true, shouldRetry: false });
    expect(onCommitted).toHaveBeenCalledWith('user-123');
    expect(completedUserIdRef.current).toBe('user-123');
    expect(reconcilingUserIdRef.current).toBeNull();
    expect(activeAttemptTokenRef.current).toBeNull();
  });

  it('does not commit stale userId if user signs out or switches accounts mid-migration, and still clears lock', async () => {
    const activeAttemptTokenRef = { current: null as number | null };
    const reconcilingUserIdRef = { current: null as string | null };
    const completedUserIdRef = { current: null as string | null };
    let authState: SyncGateAuthState = {
      isMounted: true,
      isAuthenticated: true,
      isConvexConfigured: true,
      currentConvexUserId: 'user-A',
      authEpoch: 1,
    };
    const onCommitted = vi.fn();

    const result = await executeSyncGateAttempt({
      userId: 'user-A',
      authEpoch: 1,
      attemptToken: 1,
      activeAttemptTokenRef,
      reconcilingUserIdRef,
      completedUserIdRef,
      getAuthState: () => authState,
      runWork: async () => {
        authState = {
          ...authState,
          currentConvexUserId: 'user-B',
          authEpoch: 2,
        };
      },
      onCommitted,
    });

    expect(result).toEqual({ committed: false, shouldRetry: false });
    expect(onCommitted).not.toHaveBeenCalled();
    expect(completedUserIdRef.current).toBeNull();
    expect(reconcilingUserIdRef.current).toBeNull();
    expect(activeAttemptTokenRef.current).toBeNull();
    expect(canCommitSyncGate(authState, 'user-A', 1)).toBe(false);
  });

  it('prevents stale Attempt 1 from committing or clobbering Attempt 2 lock after sign-out + immediate re-sign-in as the same user (resolve path)', async () => {
    const activeAttemptTokenRef = { current: null as number | null };
    const reconcilingUserIdRef = { current: null as string | null };
    const completedUserIdRef = { current: null as string | null };
    let authState: SyncGateAuthState = {
      isMounted: true,
      isAuthenticated: true,
      isConvexConfigured: true,
      currentConvexUserId: 'user-A',
      authEpoch: 1,
    };
    const onCommitted = vi.fn();

    const d1 = createDeferred<void>();
    const d2 = createDeferred<void>();

    const p1 = executeSyncGateAttempt({
      userId: 'user-A',
      authEpoch: 1,
      attemptToken: 1,
      activeAttemptTokenRef,
      reconcilingUserIdRef,
      completedUserIdRef,
      getAuthState: () => authState,
      runWork: () => d1.promise,
      onCommitted,
    });

    // Simulate sign-out -> increments authEpoch and clears active refs
    authState = { ...authState, isAuthenticated: false, authEpoch: 2 };
    activeAttemptTokenRef.current = null;
    reconcilingUserIdRef.current = null;
    completedUserIdRef.current = null;

    // Simulate immediate re-sign-in as the same user -> Attempt 2 starts
    authState = { ...authState, isAuthenticated: true, currentConvexUserId: 'user-A', authEpoch: 2 };
    const p2 = executeSyncGateAttempt({
      userId: 'user-A',
      authEpoch: 2,
      attemptToken: 2,
      activeAttemptTokenRef,
      reconcilingUserIdRef,
      completedUserIdRef,
      getAuthState: () => authState,
      runWork: () => d2.promise,
      onCommitted,
    });

    // Stale Attempt 1 resolves while Attempt 2 is still in flight
    d1.resolve();
    const res1 = await p1;

    expect(res1).toEqual({ committed: false, shouldRetry: false });
    expect(onCommitted).not.toHaveBeenCalled();
    expect(completedUserIdRef.current).toBeNull();
    expect(reconcilingUserIdRef.current).toBe('user-A');
    expect(activeAttemptTokenRef.current).toBe(2);

    // Attempt 2 resolves and commits cleanly
    d2.resolve();
    const res2 = await p2;

    expect(res2).toEqual({ committed: true, shouldRetry: false });
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(onCommitted).toHaveBeenCalledWith('user-A');
    expect(completedUserIdRef.current).toBe('user-A');
    expect(reconcilingUserIdRef.current).toBeNull();
    expect(activeAttemptTokenRef.current).toBeNull();
  });

  it('prevents stale Attempt 1 rejection from triggering retry or clobbering Attempt 2 lock after sign-out + re-sign-in as the same user (reject path)', async () => {
    const activeAttemptTokenRef = { current: null as number | null };
    const reconcilingUserIdRef = { current: null as string | null };
    const completedUserIdRef = { current: null as string | null };
    let authState: SyncGateAuthState = {
      isMounted: true,
      isAuthenticated: true,
      isConvexConfigured: true,
      currentConvexUserId: 'user-A',
      authEpoch: 1,
    };
    const onCommitted = vi.fn();

    const d1 = createDeferred<void>();
    const d2 = createDeferred<void>();

    const p1 = executeSyncGateAttempt({
      userId: 'user-A',
      authEpoch: 1,
      attemptToken: 1,
      activeAttemptTokenRef,
      reconcilingUserIdRef,
      completedUserIdRef,
      getAuthState: () => authState,
      runWork: () => d1.promise,
      onCommitted,
    });

    // Sign out & immediately re-sign in as the same user
    authState = { ...authState, isAuthenticated: false, authEpoch: 2 };
    activeAttemptTokenRef.current = null;
    reconcilingUserIdRef.current = null;
    completedUserIdRef.current = null;

    authState = { ...authState, isAuthenticated: true, currentConvexUserId: 'user-A', authEpoch: 2 };
    const p2 = executeSyncGateAttempt({
      userId: 'user-A',
      authEpoch: 2,
      attemptToken: 2,
      activeAttemptTokenRef,
      reconcilingUserIdRef,
      completedUserIdRef,
      getAuthState: () => authState,
      runWork: () => d2.promise,
      onCommitted,
    });

    // Stale Attempt 1 rejects while Attempt 2 is still in flight
    d1.reject(new Error('Unauthenticated (old session)'));
    const res1 = await p1;

    expect(res1.committed).toBe(false);
    expect(res1.shouldRetry).toBe(false);
    expect(res1.error).toBeInstanceOf(Error);
    expect(reconcilingUserIdRef.current).toBe('user-A');
    expect(activeAttemptTokenRef.current).toBe(2);

    // Attempt 2 resolves cleanly
    d2.resolve();
    const res2 = await p2;

    expect(res2).toEqual({ committed: true, shouldRetry: false });
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(reconcilingUserIdRef.current).toBeNull();
    expect(activeAttemptTokenRef.current).toBeNull();
  });

  it('clears reconciling lock in finally and requests retry when migration throws while still authenticated', async () => {
    const activeAttemptTokenRef = { current: null as number | null };
    const reconcilingUserIdRef = { current: null as string | null };
    const completedUserIdRef = { current: null as string | null };
    const authState: SyncGateAuthState = {
      isMounted: true,
      isAuthenticated: true,
      isConvexConfigured: true,
      currentConvexUserId: 'user-123',
      authEpoch: 1,
    };
    const onCommitted = vi.fn();

    const result = await executeSyncGateAttempt({
      userId: 'user-123',
      authEpoch: 1,
      attemptToken: 1,
      activeAttemptTokenRef,
      reconcilingUserIdRef,
      completedUserIdRef,
      getAuthState: () => authState,
      runWork: async () => {
        throw new Error('Transient network failure');
      },
      onCommitted,
    });

    expect(result.committed).toBe(false);
    expect(result.shouldRetry).toBe(true);
    expect(result.error).toBeInstanceOf(Error);
    expect(onCommitted).not.toHaveBeenCalled();
    expect(completedUserIdRef.current).toBeNull();
    expect(reconcilingUserIdRef.current).toBeNull();
    expect(activeAttemptTokenRef.current).toBeNull();
  });
});

describe('createRetryableLazyView', () => {
  it('re-invokes a rejecting-then-resolving lazy factory after reset without a page reload', async () => {
    const RecoveredView: React.FC = () => React.createElement('div', null, 'Recovered');
    let attempts = 0;

    const retryable = createRetryableLazyView(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('ChunkLoadError: Loading chunk failed');
      }
      return { default: RecoveredView };
    });

    type LazyInternal = {
      _init: (payload: unknown) => React.ComponentType;
      _payload: unknown;
    };

    const firstLazy = retryable.getComponent() as unknown as LazyInternal;
    expect(retryable.getComponent()).toBe(firstLazy);

    // Trigger attempt 1 (React lazy throws the pending promise first, then throws the rejection)
    let thrownPromise: Promise<unknown> | null = null;
    try {
      firstLazy._init(firstLazy._payload);
    } catch (thrown) {
      thrownPromise = thrown as Promise<unknown>;
    }
    expect(thrownPromise).toBeInstanceOf(Promise);
    await thrownPromise?.catch(() => undefined);

    expect(attempts).toBe(1);
    expect(() => firstLazy._init(firstLazy._payload)).toThrow('ChunkLoadError');

    // Resetting creates a fresh React.lazy wrapper so the next render retries import()
    retryable.reset();
    const secondLazy = retryable.getComponent() as unknown as LazyInternal;
    expect(secondLazy).not.toBe(firstLazy);

    let secondPromise: Promise<unknown> | null = null;
    try {
      secondLazy._init(secondLazy._payload);
    } catch (thrown) {
      secondPromise = thrown as Promise<unknown>;
    }
    expect(secondPromise).toBeInstanceOf(Promise);
    await secondPromise;

    expect(attempts).toBe(2);
    expect(secondLazy._init(secondLazy._payload)).toBe(RecoveredView);
  });
});

describe('CloudSyncCard & ProfileSummaryCard timeout/offline guards', () => {
  const baseAuth = {
    isAuthenticated: false,
    user: null,
    isSyncing: false,
    lastSyncedAt: null,
    syncError: null,
    isTokenExpired: false,
  };

  const noopAsync = async () => undefined;
  const noop = () => undefined;

  it('never renders Continue with Google while expecting a cloud session across hydrating, offline, and online-timeout states', () => {
    const hydratingHtml = renderToStaticMarkup(
      React.createElement(CloudSyncCard, {
        auth: baseAuth,
        isHydrating: true,
        isExpectingCloudSession: true,
        isOfflineUnavailable: false,
        loginWithGoogle: noopAsync,
        logout: noop,
        syncWithCloud: noopAsync,
      })
    );
    expect(hydratingHtml).toContain('Restoring cloud session...');
    expect(hydratingHtml).not.toContain('Continue with Google');

    const offlineHtml = renderToStaticMarkup(
      React.createElement(CloudSyncCard, {
        auth: baseAuth,
        isHydrating: false,
        isExpectingCloudSession: true,
        isOfflineUnavailable: true,
        loginWithGoogle: noopAsync,
        logout: noop,
        syncWithCloud: noopAsync,
      })
    );
    expect(offlineHtml).toContain('Cloud account offline — reconnect to sync');
    expect(offlineHtml).not.toContain('animate-spin');
    expect(offlineHtml).not.toContain('Continue with Google');

    const onlineTimeoutHtml = renderToStaticMarkup(
      React.createElement(CloudSyncCard, {
        auth: baseAuth,
        isHydrating: false,
        isExpectingCloudSession: true,
        isOfflineUnavailable: false,
        loginWithGoogle: noopAsync,
        logout: noop,
        syncWithCloud: noopAsync,
      })
    );
    expect(onlineTimeoutHtml).toContain('Unable to reach your cloud session — reconnect to sync');
    expect(onlineTimeoutHtml).not.toContain('animate-spin');
    expect(onlineTimeoutHtml).not.toContain('Continue with Google');

    const settledGuestHtml = renderToStaticMarkup(
      React.createElement(CloudSyncCard, {
        auth: baseAuth,
        isHydrating: false,
        isExpectingCloudSession: false,
        isOfflineUnavailable: false,
        loginWithGoogle: noopAsync,
        logout: noop,
        syncWithCloud: noopAsync,
      })
    );
    expect(settledGuestHtml).toContain('Continue with Google');
  });

  it('renders static offline placeholders without guest defaults or pulse when ProfileSummaryCard is blocked on cache miss offline', () => {
    const html = renderToStaticMarkup(
      React.createElement(ProfileSummaryCard, {
        profile: {
          displayName: 'Focus Practitioner',
          avatarEmoji: '',
          dailyGoalMinutes: 120,
        },
        updateProfile: noopAsync,
        sessions: [],
        tags: [
          { id: 't1', name: 'Deep Work', color: '#6750A4', createdAt: '2026-01-01T00:00:00Z', isArchived: false },
        ],
        isAuthenticated: false,
        hasCachedCloudProfile: false,
        isHydrating: true,
        isProfileSkeleton: true,
        isTagsSkeleton: true,
        isSessionsLoading: true,
        isOfflineUnavailable: true,
      })
    );
    expect(html).toContain('Offline — reconnect to load profile');
    expect(html).toContain('aria-label="Tags count unavailable offline"');
    expect(html).not.toContain('Focus Practitioner');
    expect(html).not.toContain('Focus Account');
    expect(html).not.toContain('animate-pulse');
  });
});

