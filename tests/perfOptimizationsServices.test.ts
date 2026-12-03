// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NotificationService } from '../src/services/notification/NotificationService';

describe('NotificationService deferred Service Worker registration', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalNavigator = globalThis.navigator;

  function installBrowserStubs(options: {
    readyState?: DocumentReadyState;
    includeRequestIdleCallback?: boolean;
  }) {
    const loadListeners = new Set<() => void>();
    const idleCallbacks = new Map<number, () => void>();
    let nextIdleId = 1;

    const fakeSubscription = {
      endpoint: 'https://push.example.test/sub-1',
    } as unknown as PushSubscription;

    const fakeRegistration = {
      active: { state: 'activated' },
      update: vi.fn(async () => {}),
      pushManager: {
        getSubscription: vi.fn(async () => fakeSubscription),
      },
    } as unknown as ServiceWorkerRegistration;

    const registerMock = vi.fn(async () => fakeRegistration);
    const getRegistrationMock = vi.fn(async () => undefined as ServiceWorkerRegistration | undefined);
    const swAddEventListener = vi.fn();
    const swRemoveEventListener = vi.fn();
    const cancelIdleCallbackMock = vi.fn((id: number) => {
      idleCallbacks.delete(id);
    });
    const requestIdleCallbackMock = vi.fn((cb: () => void) => {
      const id = nextIdleId++;
      idleCallbacks.set(id, cb);
      return id;
    });

    const winObj: Record<string, unknown> = {
      Notification: { permission: 'granted' },
      PushManager: class {},
      addEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === 'load') loadListeners.add(cb);
      }),
      removeEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === 'load') loadListeners.delete(cb);
      }),
    };
    if (options.includeRequestIdleCallback) {
      winObj.requestIdleCallback = requestIdleCallbackMock;
      winObj.cancelIdleCallback = cancelIdleCallbackMock;
    }

    vi.stubGlobal('window', winObj);
    vi.stubGlobal('navigator', {
      serviceWorker: {
        register: registerMock,
        getRegistration: getRegistrationMock,
        ready: new Promise(() => {}),
        addEventListener: swAddEventListener,
        removeEventListener: swRemoveEventListener,
      },
    });
    vi.stubGlobal('document', {
      readyState: options.readyState ?? 'loading',
      visibilityState: 'visible',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    return {
      fakeRegistration,
      fakeSubscription,
      registerMock,
      getRegistrationMock,
      requestIdleCallbackMock,
      cancelIdleCallbackMock,
      winObj,
      fireLoad() {
        for (const cb of Array.from(loadListeners)) {
          loadListeners.delete(cb);
          cb();
        }
      },
      fireIdleCallbacks() {
        for (const [id, cb] of Array.from(idleCallbacks.entries())) {
          idleCallbacks.delete(id);
          cb();
        }
      },
      loadListeners,
      idleCallbacks,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    }
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    }
    if (originalNavigator === undefined) {
      delete (globalThis as Record<string, unknown>).navigator;
    }
  });

  it('defers SW registration until load + idle when document.readyState is loading', () => {
    const env = installBrowserStubs({
      readyState: 'loading',
      includeRequestIdleCallback: true,
    });

    const svc = new NotificationService();
    expect(env.registerMock).not.toHaveBeenCalled();
    expect(env.requestIdleCallbackMock).not.toHaveBeenCalled();
    expect(env.loadListeners.size).toBe(1);

    // Fire window 'load' -> schedules idle callback, still hasn't registered yet
    env.fireLoad();
    expect(env.requestIdleCallbackMock).toHaveBeenCalledTimes(1);
    expect(env.registerMock).not.toHaveBeenCalled();

    // Fire idle callback -> registers /sw.js
    env.fireIdleCallbacks();
    expect(env.registerMock).toHaveBeenCalledTimes(1);
    expect(env.registerMock).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' });

    svc.destroy();
  });

  it('schedules idle immediately via setTimeout fallback when document.readyState is complete and requestIdleCallback is absent', () => {
    const env = installBrowserStubs({
      readyState: 'complete',
      includeRequestIdleCallback: false,
    });

    const svc = new NotificationService();
    expect(env.loadListeners.size).toBe(0);
    expect(env.registerMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(999);
    expect(env.registerMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(env.registerMock).toHaveBeenCalledTimes(1);

    svc.destroy();
  });

  it('deduplicates on-demand registration via getPushSubscriptionState() called before load with later deferred callback', async () => {
    const env = installBrowserStubs({
      readyState: 'loading',
      includeRequestIdleCallback: true,
    });

    const svc = new NotificationService();
    expect(env.registerMock).not.toHaveBeenCalled();

    // On-demand public call before window 'load' fires
    const sub = await svc.getPushSubscriptionState();
    expect(sub).toBe(env.fakeSubscription);
    expect(env.registerMock).toHaveBeenCalledTimes(1);

    // Later 'load' + idle fires -> must NOT call register() a second time
    env.fireLoad();
    env.fireIdleCallbacks();
    expect(env.registerMock).toHaveBeenCalledTimes(1);

    svc.destroy();
  });

  it('does not register a Service Worker when public methods are called after destroy()', async () => {
    const env = installBrowserStubs({
      readyState: 'loading',
      includeRequestIdleCallback: true,
    });

    const svc = new NotificationService();
    svc.destroy();

    const sub = await svc.getPushSubscriptionState();
    expect(sub).toBeNull();
    expect(env.registerMock).not.toHaveBeenCalled();
  });

  it('destroy() cancels pending load listener, idle callback, and fallback timer', () => {
    // Pending 'load' listener
    const env1 = installBrowserStubs({
      readyState: 'loading',
      includeRequestIdleCallback: true,
    });
    const svc1 = new NotificationService();
    expect(env1.loadListeners.size).toBe(1);
    svc1.destroy();
    expect(env1.loadListeners.size).toBe(0);
    env1.fireLoad();
    env1.fireIdleCallbacks();
    expect(env1.registerMock).not.toHaveBeenCalled();

    // Pending setTimeout fallback
    const env2 = installBrowserStubs({
      readyState: 'complete',
      includeRequestIdleCallback: false,
    });
    const svc2 = new NotificationService();
    svc2.destroy();
    vi.advanceTimersByTime(5_000);
    expect(env2.registerMock).not.toHaveBeenCalled();
  });
});

describe('triggerCompletionConfetti() dynamic import', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock('canvas-confetti');
  });

  it('dynamically loads and invokes canvas-confetti', async () => {
    const mockConfetti = vi.fn().mockResolvedValueOnce(null);
    vi.doMock('canvas-confetti', () => ({ default: mockConfetti }));
    const { triggerCompletionConfetti } = await import('../src/utils/confetti');

    triggerCompletionConfetti();
    await new Promise((r) => setTimeout(r, 0));

    expect(mockConfetti).toHaveBeenCalledTimes(1);
  });

  it('catches dynamic import failures without unhandled rejection', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const importError = new Error('Chunk load failed');
    vi.doMock('canvas-confetti', () => {
      throw importError;
    });

    const { triggerCompletionConfetti } = await import('../src/utils/confetti');
    triggerCompletionConfetti();
    await new Promise((r) => setTimeout(r, 0));

    expect(warnSpy).toHaveBeenCalledWith(
      'Confetti trigger failed:',
      expect.any(Error)
    );
    warnSpy.mockRestore();
  });

  it('catches async rejection returned by confetti() without unhandled rejection', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const asyncError = new Error('Canvas context lost');
    const mockConfetti = vi.fn().mockRejectedValueOnce(asyncError);
    vi.doMock('canvas-confetti', () => ({ default: mockConfetti }));

    const { triggerCompletionConfetti } = await import('../src/utils/confetti');
    triggerCompletionConfetti();
    await new Promise((r) => setTimeout(r, 0));

    expect(warnSpy).toHaveBeenCalledWith('Confetti trigger failed:', asyncError);
    warnSpy.mockRestore();
  });
});
