// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NotificationService } from '../src/services/notification/NotificationService';

describe('BUG-5 regression: NotificationService deferred SW registration & defensive guards', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalNavigator = globalThis.navigator;

  function installBrowserStubs(options: {
    readyState?: DocumentReadyState;
    includeDocument?: boolean;
    includeWindowListeners?: boolean;
    includeRequestIdleCallback?: boolean;
    includeCancelIdleCallback?: boolean;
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
    };
    if (options.includeWindowListeners !== false) {
      winObj.addEventListener = vi.fn((event: string, cb: () => void) => {
        if (event === 'load') loadListeners.add(cb);
      });
      winObj.removeEventListener = vi.fn((event: string, cb: () => void) => {
        if (event === 'load') loadListeners.delete(cb);
      });
    }
    if (options.includeRequestIdleCallback) {
      winObj.requestIdleCallback = requestIdleCallbackMock;
    }
    if (options.includeCancelIdleCallback) {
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

    if (options.includeDocument === false) {
      vi.stubGlobal('document', undefined);
    } else {
      vi.stubGlobal('document', {
        readyState: options.readyState ?? 'loading',
        visibilityState: 'visible',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });
    }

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
      includeCancelIdleCallback: true,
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
      includeCancelIdleCallback: true,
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
      includeCancelIdleCallback: true,
    });

    const svc = new NotificationService();
    svc.destroy();

    const sub = await svc.getPushSubscriptionState();
    expect(sub).toBeNull();
    expect(env.registerMock).not.toHaveBeenCalled();
  });

  it('destroy() cancels pending load listener, idle callback, and timer, and guards against uncancelled callbacks', () => {
    // Case 1: destroy() while waiting for 'load'
    const env1 = installBrowserStubs({
      readyState: 'loading',
      includeRequestIdleCallback: true,
      includeCancelIdleCallback: true,
    });
    const svc1 = new NotificationService();
    expect(env1.loadListeners.size).toBe(1);
    svc1.destroy();
    expect(env1.loadListeners.size).toBe(0);
    env1.fireLoad();
    env1.fireIdleCallbacks();
    expect(env1.registerMock).not.toHaveBeenCalled();

    // Case 2: destroy() when requestIdleCallback exists WITHOUT cancelIdleCallback
    const env2 = installBrowserStubs({
      readyState: 'complete',
      includeRequestIdleCallback: true,
      includeCancelIdleCallback: false,
    });
    const svc2 = new NotificationService();
    expect(env2.idleCallbacks.size).toBe(1);
    svc2.destroy();
    // Even though cancelIdleCallback is missing and the browser invokes the callback,
    // the destroyed guard prevents registerServiceWorker() from firing.
    env2.fireIdleCallbacks();
    expect(env2.registerMock).not.toHaveBeenCalled();

    // Case 3: destroy() while setTimeout fallback is pending
    const env3 = installBrowserStubs({
      readyState: 'complete',
      includeRequestIdleCallback: false,
    });
    const svc3 = new NotificationService();
    svc3.destroy();
    vi.advanceTimersByTime(5_000);
    expect(env3.registerMock).not.toHaveBeenCalled();
  });

  it('does not throw when window lacks addEventListener/removeEventListener or document is undefined', () => {
    const env = installBrowserStubs({
      includeDocument: false,
      includeWindowListeners: false,
      includeRequestIdleCallback: false,
    });

    expect(() => {
      const svc = new NotificationService();
      vi.advanceTimersByTime(1_000);
      expect(env.registerMock).toHaveBeenCalledTimes(1);
      svc.destroy();
    }).not.toThrow();
  });
});

describe('BUG-4 regression: triggerCompletionConfetti()', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock('canvas-confetti');
  });

  it('calls canvas-confetti with expected options on happy path', async () => {
    const mockConfetti = vi.fn().mockResolvedValueOnce(null);
    vi.doMock('canvas-confetti', () => ({ default: mockConfetti }));
    const { triggerCompletionConfetti } = await import('../src/utils/confetti');

    triggerCompletionConfetti();
    await new Promise((r) => setTimeout(r, 0));

    expect(mockConfetti).toHaveBeenCalledTimes(1);
    expect(mockConfetti).toHaveBeenCalledWith(
      expect.objectContaining({
        particleCount: 70,
        spread: 60,
        origin: { y: 0.7 },
      })
    );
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
