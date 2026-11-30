import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', () => ({
  default: {},
  useRef: <T,>(initial: T) => ({ current: initial }),
  useCallback: <T,>(fn: T) => fn,
}));

const mockIsMobileDevice = vi.fn(() => false);
vi.mock('../src/utils/environment', () => ({
  isMobileDevice: () => mockIsMobileDevice(),
}));

import { SoundService } from '../src/services/audio/SoundService';
import {
  CROSS_TAB_ALERT_CLAIM_KEY,
  useTimerAlerts,
} from '../src/context/timer/useTimerAlerts';
import { NotificationService } from '../src/services/notification/NotificationService';
import { DEFAULT_SETTINGS, UserSettings } from '../src/types/settings';

function createMockAudioContext(options: {
  initialState?: AudioContextState | 'interrupted';
  resumeBehavior?: 'resolve-running' | 'hang' | 'stay-suspended';
}) {
  let state: AudioContextState | 'interrupted' = options.initialState ?? 'running';
  const startedOscs: number[] = [];

  const ctx = {
    get state() {
      return state;
    },
    currentTime: 10,
    destination: {},
    addEventListener: vi.fn(),
    close: vi.fn(async () => {
      state = 'closed';
    }),
    resume: vi.fn(() => {
      if (options.resumeBehavior === 'hang') {
        return new Promise<void>(() => {});
      }
      if (options.resumeBehavior === 'stay-suspended') {
        return Promise.resolve();
      }
      state = 'running';
      return Promise.resolve();
    }),
    createOscillator: vi.fn(() => ({
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn((t: number) => {
        startedOscs.push(t);
      }),
      stop: vi.fn(),
      onended: null as (() => void) | null,
    })),
    createGain: vi.fn(() => ({
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    startedOscs,
  };

  return ctx;
}

describe('SoundService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('recycles a wedged AudioContext when resume() hangs past RESUME_TIMEOUT_MS and plays the chime', async () => {
    const wedgedCtx = createMockAudioContext({
      initialState: 'interrupted',
      resumeBehavior: 'hang',
    });
    const freshCtx = createMockAudioContext({
      initialState: 'running',
      resumeBehavior: 'resolve-running',
    });

    const AudioContextMock = vi
      .fn()
      .mockImplementationOnce(function () {
        return wedgedCtx;
      })
      .mockImplementationOnce(function () {
        return freshCtx;
      });

    vi.stubGlobal('window', { AudioContext: AudioContextMock });

    const service = new SoundService();
    const playPromise = service.playChime(0.8);

    // Advance past RESUME_TIMEOUT_MS (800ms) but well under STALE_RESUME_THRESHOLD_MS (2000ms)
    await vi.advanceTimersByTimeAsync(850);

    const played = await playPromise;
    expect(played).toBe(true);
    expect(AudioContextMock).toHaveBeenCalledTimes(2);
    expect(wedgedCtx.close).toHaveBeenCalledTimes(1);
    expect(freshCtx.startedOscs).toHaveLength(3);
  });

  it('returns false when AudioContext stays suspended (autoplay blocked) even after recycle', async () => {
    const blockedCtx1 = createMockAudioContext({
      initialState: 'suspended',
      resumeBehavior: 'stay-suspended',
    });
    const blockedCtx2 = createMockAudioContext({
      initialState: 'suspended',
      resumeBehavior: 'stay-suspended',
    });

    const AudioContextMock = vi
      .fn()
      .mockImplementationOnce(function () {
        return blockedCtx1;
      })
      .mockImplementationOnce(function () {
        return blockedCtx2;
      });

    vi.stubGlobal('window', { AudioContext: AudioContextMock });

    const service = new SoundService();
    const played = await service.playChime(0.8);
    expect(played).toBe(false);
    expect(blockedCtx1.startedOscs).toHaveLength(0);
    expect(blockedCtx2.startedOscs).toHaveLength(0);
  });
});

describe('useTimerAlerts', () => {
  const baseSettings: UserSettings = {
    ...DEFAULT_SETTINGS,
    soundEnabled: true,
    soundVolume: 0.75,
    notificationsEnabled: true,
  };

  beforeEach(() => {
    mockIsMobileDevice.mockReturnValue(false);
    vi.stubGlobal('document', { visibilityState: 'hidden' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(CROSS_TAB_ALERT_CLAIM_KEY);
    }
  });

  it('plays the in-app chime on desktop when the tab is backgrounded and Web Push is active', () => {
    const playChime = vi.fn(async () => true);
    const notify = vi.fn(async () => true);

    const { dispatchCompletionAlert } = useTimerAlerts({
      timerRunIdRef: { current: 'run-desktop-bg-push' },
      settingsRef: { current: baseSettings },
      sound: { playChime } as unknown as SoundService,
      notifications: {
        hasPermission: () => true,
        getPushStatus: () => 'active',
        notify,
      } as unknown as NotificationService,
    });

    dispatchCompletionAlert('WORK', 'run-desktop-bg-push');

    expect(playChime).toHaveBeenCalledWith(0.75);
    expect(notify).not.toHaveBeenCalled();
  });

  it('plays chime and shows silent local banner on backgrounded desktop without Web Push', async () => {
    const playChime = vi.fn(async () => true);
    const notify = vi.fn(async () => true);

    const { dispatchCompletionAlert } = useTimerAlerts({
      timerRunIdRef: { current: 'run-desktop-bg-local' },
      settingsRef: { current: baseSettings },
      sound: { playChime } as unknown as SoundService,
      notifications: {
        hasPermission: () => true,
        getPushStatus: () => 'unsubscribed',
        notify,
      } as unknown as NotificationService,
    });

    dispatchCompletionAlert('WORK', 'run-desktop-bg-local');

    expect(playChime).toHaveBeenCalledWith(0.75);
    await vi.waitFor(() => {
      expect(notify).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        false,
        'run-desktop-bg-local',
        { silent: true }
      );
    });
  });

  it('falls back to non-silent local notification on backgrounded desktop if playChime is blocked', async () => {
    const playChime = vi.fn(async () => false);
    const notify = vi.fn(async () => true);

    const { dispatchCompletionAlert } = useTimerAlerts({
      timerRunIdRef: { current: 'run-desktop-bg-blocked' },
      settingsRef: { current: baseSettings },
      sound: { playChime } as unknown as SoundService,
      notifications: {
        hasPermission: () => true,
        getPushStatus: () => 'unsubscribed',
        notify,
      } as unknown as NotificationService,
    });

    dispatchCompletionAlert('WORK', 'run-desktop-bg-blocked');

    expect(playChime).toHaveBeenCalledWith(0.75);
    await vi.waitFor(() => {
      expect(notify).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        false,
        'run-desktop-bg-blocked',
        { silent: false }
      );
    });
  });

  it('delegates to Web Push without local chime on backgrounded mobile devices', () => {
    mockIsMobileDevice.mockReturnValue(true);
    const playChime = vi.fn(async () => true);
    const notify = vi.fn(async () => true);

    const { dispatchCompletionAlert } = useTimerAlerts({
      timerRunIdRef: { current: 'run-mobile-bg-push' },
      settingsRef: { current: baseSettings },
      sound: { playChime } as unknown as SoundService,
      notifications: {
        hasPermission: () => true,
        getPushStatus: () => 'active',
        notify,
      } as unknown as NotificationService,
    });

    dispatchCompletionAlert('WORK', 'run-mobile-bg-push');

    expect(playChime).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
