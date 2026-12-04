import { describe, it, expect } from 'vitest';
import { computeTimerProgressFraction } from '../src/components/timer/TimerDisplay';

describe('computeTimerProgressFraction (Issue #29 & #30)', () => {
  it('uses server-aligned nowMs when RUNNING and clamps strictly to [0, 1]', () => {
    const targetEndTime = 1_700_000_300_000;

    // 150s left out of 300s -> 0.5
    expect(
      computeTimerProgressFraction({
        status: 'RUNNING',
        remainingSeconds: 150,
        totalSeconds: 300,
        targetEndTime,
        nowMs: targetEndTime - 150_000,
      })
    ).toBeCloseTo(0.5, 6);

    // Clock behind target by more than totalSeconds -> clamped to 1
    expect(
      computeTimerProgressFraction({
        status: 'RUNNING',
        remainingSeconds: 300,
        totalSeconds: 300,
        targetEndTime,
        nowMs: targetEndTime - 400_000,
      })
    ).toBe(1);

    // 1s remaining on a 180-minute session stays strictly positive (> 0)
    expect(
      computeTimerProgressFraction({
        status: 'RUNNING',
        remainingSeconds: 1,
        totalSeconds: 180 * 60,
        targetEndTime,
        nowMs: targetEndTime - 1000,
      })
    ).toBeGreaterThan(0);

    // Past completion (00:00) -> exactly 0
    expect(
      computeTimerProgressFraction({
        status: 'RUNNING',
        remainingSeconds: 0,
        totalSeconds: 300,
        targetEndTime,
        nowMs: targetEndTime + 500,
      })
    ).toBe(0);
  });

  it('computes ratio from remainingSeconds/totalSeconds when IDLE or PAUSED and handles invalid totals', () => {
    expect(
      computeTimerProgressFraction({
        status: 'PAUSED',
        remainingSeconds: 150,
        totalSeconds: 300,
        targetEndTime: null,
        nowMs: Date.now(),
      })
    ).toBeCloseTo(0.5, 6);

    expect(
      computeTimerProgressFraction({
        status: 'IDLE',
        remainingSeconds: 300,
        totalSeconds: 0,
        targetEndTime: null,
        nowMs: Date.now(),
      })
    ).toBe(0);
  });
});
