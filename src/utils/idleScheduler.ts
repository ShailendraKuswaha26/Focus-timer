interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

interface IdleCallbackWindow {
  requestIdleCallback?: (
    callback: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void,
    options?: { timeout?: number }
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
}

/**
 * Returns false on metered/constrained connections (Save-Data or 2G) so
 * background prefetching doesn't waste bandwidth for constrained users.
 */
export function shouldPrefetchInBackground(): boolean {
  if (typeof navigator === 'undefined') return true;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!connection) return true;
  if (connection.saveData) return false;
  if (connection.effectiveType === '2g' || connection.effectiveType === 'slow-2g') {
    return false;
  }
  return true;
}

/**
 * Schedules a low-priority callback to run once the browser is idle, falling back
 * to a short timer on environments without requestIdleCallback (e.g. Safari).
 * Returns a cancel function safe to call from React effect cleanups.
 */
export function scheduleIdleWork(
  callback: () => void,
  options: { timeoutMs?: number; fallbackDelayMs?: number } = {}
): () => void {
  const { timeoutMs = 2500, fallbackDelayMs = 1200 } = options;
  let cancelled = false;

  const run = () => {
    if (!cancelled) callback();
  };

  if (typeof window !== 'undefined') {
    const win = window as Window & IdleCallbackWindow;
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(run, { timeout: timeoutMs });
      return () => {
        cancelled = true;
        if (typeof win.cancelIdleCallback === 'function') {
          win.cancelIdleCallback(idleId);
        }
      };
    }
  }

  const timerId = setTimeout(run, fallbackDelayMs);
  return () => {
    cancelled = true;
    clearTimeout(timerId);
  };
}
