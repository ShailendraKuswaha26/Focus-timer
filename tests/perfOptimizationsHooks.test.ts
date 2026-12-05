// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  harnessUseState,
  harnessUseEffect,
  harnessUseRef,
  harnessUseCallback,
  harnessUseMemo,
  renderHook,
} from './helpers/reactHookHarness';
import type { CompletedSession } from '../src/types/session';
import type { CoffeeCup } from '../src/types/coffee';
import type { UserSettings } from '../src/types/settings';
import type { NotificationService, PushSubscriptionStatus } from '../src/services/notification/NotificationService';

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: harnessUseState,
    useEffect: harnessUseEffect,
    useRef: harnessUseRef,
    useCallback: harnessUseCallback,
    useMemo: harnessUseMemo,
  };
});

const mockSessionsGetAll = vi.fn<() => Promise<CompletedSession[]>>();
const mockCoffeeGetAll = vi.fn<() => Promise<CoffeeCup[]>>();
const mockSettingsGetSync = vi.fn<() => UserSettings>();

vi.mock('../src/context/services', () => ({
  sessionRepository: {
    getAll: () => mockSessionsGetAll(),
    add: vi.fn(),
  },
  coffeeRepository: {
    getAll: () => mockCoffeeGetAll(),
    addCup: vi.fn(),
    removeCup: vi.fn(),
  },
  settingsRepository: {
    getSync: () => mockSettingsGetSync(),
  },
}));

import { useSessionsData } from '../src/hooks/data/useSessionsData';
import { useCoffeeData } from '../src/hooks/data/useCoffeeData';
import { usePushSubscriptionSync } from '../src/hooks/usePushSubscriptionSync';

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const baseConvexSync = {
  isConvexConfigured: true,
  isConvexConnected: true,
  convexUser: undefined,
  convexSessions: undefined,
  convexCoffee: undefined,
  vapidPublicKey: undefined,
  devicePushStatus: undefined,
  mutations: {
    recordSession: vi.fn(),
    addCup: vi.fn(),
    removeCup: vi.fn(),
  },
} as unknown as Parameters<typeof useSessionsData>[0]['convexSync'];

const staleSession: CompletedSession = {
  id: 'stale-s1',
  tagId: null,
  sessionType: 'WORK',
  durationSeconds: 1500,
  completedAt: '2026-04-01T10:00:00.000Z',
};
const cloudSession: CompletedSession = {
  id: 'cloud-s1',
  tagId: null,
  sessionType: 'WORK',
  durationSeconds: 1500,
  completedAt: '2026-04-02T10:00:00.000Z',
};
const staleCup: CoffeeCup = {
  id: 'stale-c1',
  date: '2026-04-01',
  tagId: null,
  createdAt: '2026-04-01T08:00:00.000Z',
};
const cloudCup: CoffeeCup = {
  id: 'cloud-c1',
  date: '2026-04-02',
  tagId: null,
  createdAt: '2026-04-02T08:00:00.000Z',
};

describe.each([
  {
    name: 'useSessionsData',
    useTargetHook: useSessionsData as (
      props: Parameters<typeof useSessionsData>[0]
    ) => { items: unknown[] },
    selectItems: (res: ReturnType<typeof useSessionsData>) => res.sessions,
    getMock: () => mockSessionsGetAll,
    staleItem: staleSession,
    cloudItem: cloudSession,
    cloudField: 'convexSessions' as const,
  },
  {
    name: 'useCoffeeData',
    useTargetHook: useCoffeeData as (
      props: Parameters<typeof useCoffeeData>[0]
    ) => { items: unknown[] },
    selectItems: (res: ReturnType<typeof useCoffeeData>) => res.coffeeCups,
    getMock: () => mockCoffeeGetAll,
    staleItem: staleCup,
    cloudItem: cloudCup,
    cloudField: 'convexCoffee' as const,
  },
])('$name guest lazy-load & sign-out/session-expiry guards', ({
  useTargetHook,
  selectItems,
  getMock,
  staleItem,
  cloudItem,
  cloudField,
}) => {
  const getItems = (res: unknown) =>
    selectItems(res as never);

  beforeEach(() => {
    vi.clearAllMocks();
    getMock().mockResolvedValue([staleItem] as never);
  });

  it('skips localStorage getAll() on cloud mount', async () => {
    const hook = renderHook(useTargetHook, {
      isAuthenticated: true,
      isLoggingOut: false,
      isExpectingCloudSession: true,
      convexSync: {
        ...baseConvexSync,
        [cloudField]: [cloudItem],
      } as typeof baseConvexSync,
    });

    await flushMicrotasks();
    expect(getMock()).not.toHaveBeenCalled();
    expect(getItems(hook.result)).toEqual([cloudItem]);
    hook.unmount();
  });

  it('does NOT call getAll() or resurrect stale localStorage data on cloud mount -> logout', async () => {
    const hook = renderHook(useTargetHook, {
      isAuthenticated: true,
      isLoggingOut: false,
      isExpectingCloudSession: true,
      convexSync: baseConvexSync,
    });
    expect(getMock()).not.toHaveBeenCalled();

    // User clicks Logout: isLoggingOut flips true, isAuthenticated & isExpectingCloudSession flip false
    hook.rerender({
      isAuthenticated: false,
      isLoggingOut: true,
      isExpectingCloudSession: false,
      convexSync: baseConvexSync,
    });
    await flushMicrotasks();

    expect(getMock()).not.toHaveBeenCalled();
    expect(getItems(hook.result)).toEqual([]);

    // Logout finishes: isLoggingOut returns to false
    hook.rerender({
      isAuthenticated: false,
      isLoggingOut: false,
      isExpectingCloudSession: false,
      convexSync: baseConvexSync,
    });
    await flushMicrotasks();

    expect(getMock()).not.toHaveBeenCalled();
    expect(getItems(hook.result)).toEqual([]);
    hook.unmount();
  });

  it('does NOT call getAll() or resurrect stale localStorage data on cloud mount -> session expiry', async () => {
    const hook = renderHook(useTargetHook, {
      isAuthenticated: true,
      isLoggingOut: false,
      isExpectingCloudSession: true,
      convexSync: baseConvexSync,
    });
    expect(getMock()).not.toHaveBeenCalled();

    // Session expires without isLoggingOut: isAuthenticated & isExpectingCloudSession flip false
    hook.rerender({
      isAuthenticated: false,
      isLoggingOut: false,
      isExpectingCloudSession: false,
      convexSync: baseConvexSync,
    });
    await flushMicrotasks();

    expect(getMock()).not.toHaveBeenCalled();
    expect(getItems(hook.result)).toEqual([]);
    hook.unmount();
  });

  it('loads guest data on cold-start expired token (isExpectingCloudSession true -> false, never authenticated)', async () => {
    const hook = renderHook(useTargetHook, {
      isAuthenticated: false,
      isLoggingOut: false,
      isExpectingCloudSession: true,
      convexSync: baseConvexSync,
    });
    await flushMicrotasks();
    expect(getMock()).not.toHaveBeenCalled();
    expect(getItems(hook.result)).toEqual([]);

    // Cold-start auth settles unauthenticated
    hook.rerender({
      isAuthenticated: false,
      isLoggingOut: false,
      isExpectingCloudSession: false,
      convexSync: baseConvexSync,
    });
    await flushMicrotasks();

    expect(getMock()).toHaveBeenCalledTimes(1);
    expect(getItems(hook.result)).toEqual([staleItem]);
    hook.unmount();
  });
});

describe('useCoffeeData todayCoffeeCups cloud split', () => {
  it('serves convexCoffeeToday when full convexCoffee is not loaded yet and prefers convexCoffee once loaded', () => {
    const todayCup: CoffeeCup = {
      id: 'today-c1',
      date: '2026-12-05',
      tagId: 'work',
      createdAt: '2026-12-05T08:00:00.000Z',
    };
    const historicalCup: CoffeeCup = {
      id: 'hist-c1',
      date: '2026-12-01',
      tagId: null,
      createdAt: '2026-12-01T08:00:00.000Z',
    };

    const hook = renderHook(useCoffeeData, {
      isAuthenticated: true,
      isLoggingOut: false,
      isExpectingCloudSession: true,
      convexSync: {
        ...baseConvexSync,
        convexCoffee: undefined,
        convexCoffeeToday: [todayCup],
      } as typeof baseConvexSync,
    });

    expect(hook.result.coffeeCups).toEqual([]);
    expect(hook.result.todayCoffeeCups).toEqual([todayCup]);

    // Once full history resolves (e.g. user visits Stats), todayCoffeeCups reads from convexCoffee
    hook.rerender({
      isAuthenticated: true,
      isLoggingOut: false,
      isExpectingCloudSession: true,
      convexSync: {
        ...baseConvexSync,
        convexCoffee: [historicalCup, todayCup],
        convexCoffeeToday: undefined,
      } as typeof baseConvexSync,
    });

    expect(hook.result.coffeeCups).toEqual([historicalCup, todayCup]);
    expect(hook.result.todayCoffeeCups).toEqual([historicalCup, todayCup]);
    hook.unmount();
  });
});

describe('usePushSubscriptionSync VAPID key loading-window handling', () => {
  function createMockNotificationService() {
    let status: PushSubscriptionStatus = 'unsubscribed';
    const statusListeners = new Set<(s: PushSubscriptionStatus) => void>();
    const resyncListeners = new Set<() => void>();

    const setStatus = (next: PushSubscriptionStatus) => {
      status = next;
      for (const listener of statusListeners) listener(next);
    };

    const syncPushSubscription = vi.fn(
      async ({ vapidPublicKey }: { vapidPublicKey: string | null | undefined }) => {
        const trimmed = vapidPublicKey?.trim();
        if (!trimmed) {
          setStatus('unconfigured');
          return {
            ok: false,
            status: 'unconfigured' as PushSubscriptionStatus,
            reason: 'VAPID public key unavailable',
          };
        }
        setStatus('active');
        return { ok: true, status: 'active' as PushSubscriptionStatus };
      }
    );

    const service = {
      getPushStatus: () => status,
      subscribePushStatus: (listener: (s: PushSubscriptionStatus) => void) => {
        statusListeners.add(listener);
        return () => statusListeners.delete(listener);
      },
      subscribePushResyncRequested: (listener: () => void) => {
        resyncListeners.add(listener);
        return () => resyncListeners.delete(listener);
      },
      resetPushStatus: vi.fn((next: PushSubscriptionStatus) => {
        setStatus(next);
      }),
      hasPermission: vi.fn(() => true),
      getPermissionState: vi.fn(() => 'granted' as const),
      syncPushSubscription,
      unsubscribePush: vi.fn(async () => {}),
      hasSubscriptionChanged: vi.fn(async () => false),
    };

    return {
      service: service as unknown as NotificationService,
      mocks: service,
    };
  }

  const enabledSettings = {
    notificationsEnabled: true,
  } as UserSettings;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockSettingsGetSync.mockReturnValue(enabledSettings);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for in-flight vapidPublicKey === undefined and succeeds when key resolves without marking unconfigured', async () => {
    const { service, mocks } = createMockNotificationService();
    const settingsRef = { current: enabledSettings };
    const registerPushSubscription = vi.fn(async () => {});

    const hook = renderHook(usePushSubscriptionSync, {
      notificationService: service,
      isConvexConfigured: true,
      isAuthenticated: true,
      isConvexConnected: true,
      notificationsEnabled: true,
      settingsRef,
      vapidPublicKey: undefined,
      registerPushSubscription,
    });

    // Trigger sync while VAPID query is still in-flight (undefined)
    const syncPromise = hook.result.syncPushSubscription();
    await flushMicrotasks();

    // Must NOT have called notificationService.syncPushSubscription with undefined
    expect(mocks.syncPushSubscription).not.toHaveBeenCalled();
    expect(hook.result.pushStatus).not.toBe('unconfigured');

    // Convex query resolves with the VAPID public key
    hook.rerender({
      notificationService: service,
      isConvexConfigured: true,
      isAuthenticated: true,
      isConvexConnected: true,
      notificationsEnabled: true,
      settingsRef,
      vapidPublicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
      registerPushSubscription,
    });

    const result = await syncPromise;
    expect(result).toEqual({ ok: true, status: 'active' });
    expect(mocks.syncPushSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        vapidPublicKey:
          'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
      })
    );
    expect(hook.result.pushStatus).toBe('active');
    hook.unmount();
  });

  it('times out cleanly with error (not unconfigured) if vapidPublicKey stays undefined', async () => {
    const { service, mocks } = createMockNotificationService();
    const settingsRef = { current: enabledSettings };
    const registerPushSubscription = vi.fn(async () => {});

    const hook = renderHook(usePushSubscriptionSync, {
      notificationService: service,
      isConvexConfigured: true,
      isAuthenticated: true,
      isConvexConnected: true,
      notificationsEnabled: true,
      settingsRef,
      vapidPublicKey: undefined,
      registerPushSubscription,
    });

    const syncPromise = hook.result.syncPushSubscription();
    await vi.advanceTimersByTimeAsync(4_000);

    const result = await syncPromise;
    expect(result).toEqual({
      ok: false,
      status: 'error',
      reason: 'VAPID public key still loading',
    });
    expect(mocks.syncPushSubscription).not.toHaveBeenCalled();
    expect(hook.result.pushStatus).not.toBe('unconfigured');
    hook.unmount();
  });

  it('still marks unconfigured when vapidPublicKey === null', async () => {
    const { service, mocks } = createMockNotificationService();
    const settingsRef = { current: enabledSettings };
    const registerPushSubscription = vi.fn(async () => {});

    const hook = renderHook(usePushSubscriptionSync, {
      notificationService: service,
      isConvexConfigured: true,
      isAuthenticated: true,
      isConvexConnected: true,
      notificationsEnabled: true,
      settingsRef,
      vapidPublicKey: null,
      registerPushSubscription,
    });

    expect(hook.result.pushStatus).toBe('unconfigured');

    const result = await hook.result.syncPushSubscription();
    expect(result.ok).toBe(false);
    expect(result.status).toBe('unconfigured');
    expect(mocks.syncPushSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ vapidPublicKey: null })
    );
    hook.unmount();
  });

  it('aborts pending VAPID wait cleanly on sign-out without invoking notificationService.syncPushSubscription', async () => {
    const { service, mocks } = createMockNotificationService();
    const settingsRef = { current: enabledSettings };
    const registerPushSubscription = vi.fn(async () => {});

    const hook = renderHook(usePushSubscriptionSync, {
      notificationService: service,
      isConvexConfigured: true,
      isAuthenticated: true,
      isConvexConnected: true,
      notificationsEnabled: true,
      settingsRef,
      vapidPublicKey: undefined,
      registerPushSubscription,
    });

    const syncPromise = hook.result.syncPushSubscription();
    await flushMicrotasks();

    // User signs out while waiting for VAPID key
    hook.rerender({
      notificationService: service,
      isConvexConfigured: true,
      isAuthenticated: false,
      isConvexConnected: true,
      notificationsEnabled: true,
      settingsRef,
      vapidPublicKey: undefined,
      registerPushSubscription,
    });

    const result = await syncPromise;
    expect(result.ok).toBe(false);
    expect(result.status).toBe('unsubscribed');
    expect(mocks.syncPushSubscription).not.toHaveBeenCalled();
    hook.unmount();
  });

  it('short-circuits waitForVapidPublicKey immediately without arming a timer when called after unmount', async () => {
    const { service, mocks } = createMockNotificationService();
    const settingsRef = { current: enabledSettings };
    const registerPushSubscription = vi.fn(async () => {});

    const hook = renderHook(usePushSubscriptionSync, {
      notificationService: service,
      isConvexConfigured: true,
      isAuthenticated: true,
      isConvexConnected: true,
      notificationsEnabled: true,
      settingsRef,
      vapidPublicKey: undefined,
      registerPushSubscription,
    });

    const staleSync = hook.result.syncPushSubscription;
    hook.unmount();

    const timerCountBefore = vi.getTimerCount();
    const result = await staleSync();
    expect(vi.getTimerCount()).toBe(timerCountBefore);
    expect(result.ok).toBe(false);
    expect(result.status).toBe('unsubscribed');
    expect(mocks.syncPushSubscription).not.toHaveBeenCalled();
  });
});
