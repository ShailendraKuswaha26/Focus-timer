/**
 * Minimal deterministic React hooks runtime for testing custom hooks in Vitest's Node environment.
 * Preserves React's exact hook indexing, dependency comparison (Object.is), declaration-order
 * useEffect execution, cleanup invocation on dep change / unmount, and re-renders on setState.
 */

interface EffectRecord {
  deps: readonly unknown[] | undefined;
  effect: () => void | (() => void);
  cleanup?: () => void;
}

interface PendingEffect {
  slotIndex: number;
  effect: () => void | (() => void);
  deps: readonly unknown[] | undefined;
}

interface HookRuntime {
  slots: unknown[];
  cursor: number;
  pendingEffects: PendingEffect[];
  scheduleRerender: () => void;
}

let activeRuntime: HookRuntime | null = null;

function depsChanged(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined
): boolean {
  if (prev === undefined || next === undefined) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function requireRuntime(): HookRuntime {
  if (!activeRuntime) {
    throw new Error('React hook called outside of renderHook harness');
  }
  return activeRuntime;
}

export function harnessUseState<T>(
  initial: T | (() => T)
): [T, (next: T | ((prev: T) => T)) => void] {
  const rt = requireRuntime();
  const idx = rt.cursor++;
  if (!(idx in rt.slots)) {
    rt.slots[idx] =
      typeof initial === 'function' ? (initial as () => T)() : initial;
  }
  const setState = (next: T | ((prev: T) => T)) => {
    const prev = rt.slots[idx] as T;
    const computed =
      typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
    if (!Object.is(prev, computed)) {
      rt.slots[idx] = computed;
      rt.scheduleRerender();
    }
  };
  return [rt.slots[idx] as T, setState];
}

export function harnessUseRef<T>(initial: T): { current: T } {
  const rt = requireRuntime();
  const idx = rt.cursor++;
  if (!(idx in rt.slots)) {
    rt.slots[idx] = { current: initial };
  }
  return rt.slots[idx] as { current: T };
}

export function harnessUseMemo<T>(
  factory: () => T,
  deps: readonly unknown[]
): T {
  const rt = requireRuntime();
  const idx = rt.cursor++;
  const prev = rt.slots[idx] as { value: T; deps: readonly unknown[] } | undefined;
  if (!prev || depsChanged(prev.deps, deps)) {
    const value = factory();
    rt.slots[idx] = { value, deps };
    return value;
  }
  return prev.value;
}

export function harnessUseCallback<T extends (...args: never[]) => unknown>(
  fn: T,
  deps: readonly unknown[]
): T {
  return harnessUseMemo(() => fn, deps);
}

export function harnessUseEffect(
  effect: () => void | (() => void),
  deps?: readonly unknown[]
): void {
  const rt = requireRuntime();
  const idx = rt.cursor++;
  const prev = rt.slots[idx] as EffectRecord | undefined;
  if (!prev || depsChanged(prev.deps, deps)) {
    rt.pendingEffects.push({ slotIndex: idx, effect, deps });
  }
}

export function renderHook<TProps, TResult>(
  useHook: (props: TProps) => TResult,
  initialProps: TProps
) {
  let currentProps = initialProps;
  let currentResult!: TResult;
  let unmounted = false;
  let isRendering = false;
  let needsRerender = false;

  const runtime: HookRuntime = {
    slots: [],
    cursor: 0,
    pendingEffects: [],
    scheduleRerender() {
      if (unmounted) return;
      if (isRendering) {
        needsRerender = true;
        return;
      }
      render();
    },
  };

  function flushEffects() {
    // Run all changed effect cleanups before running any new effect bodies,
    // strictly in declaration order, matching real React commit semantics.
    const toRun = runtime.pendingEffects.splice(0, runtime.pendingEffects.length);
    for (const item of toRun) {
      const prev = runtime.slots[item.slotIndex] as EffectRecord | undefined;
      if (prev?.cleanup) {
        prev.cleanup();
      }
    }
    for (const item of toRun) {
      const cleanup = item.effect();
      runtime.slots[item.slotIndex] = {
        deps: item.deps,
        effect: item.effect,
        cleanup: typeof cleanup === 'function' ? cleanup : undefined,
      } satisfies EffectRecord;
    }
  }

  function render() {
    if (unmounted) return;
    isRendering = true;
    try {
      do {
        needsRerender = false;
        runtime.cursor = 0;
        activeRuntime = runtime;
        try {
          currentResult = useHook(currentProps);
        } finally {
          activeRuntime = null;
        }
        flushEffects();
      } while (needsRerender && !unmounted);
    } finally {
      isRendering = false;
    }
  }

  render();

  return {
    get result() {
      return currentResult;
    },
    rerender(nextProps: TProps) {
      currentProps = nextProps;
      render();
    },
    unmount() {
      if (unmounted) return;
      unmounted = true;
      for (const slot of runtime.slots) {
        if (slot && typeof slot === 'object' && 'cleanup' in slot) {
          const rec = slot as EffectRecord;
          if (typeof rec.cleanup === 'function') {
            rec.cleanup();
          }
        }
      }
    },
  };
}
