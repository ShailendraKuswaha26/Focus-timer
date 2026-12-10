import React, { useCallback, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { SessionType, TimerStatus } from '../../types/timer';
import { formatTime } from '../../utils/formatters';
import { getAlphaColor, sanitizeHexColor } from '../../utils/colors';
import { useData } from '../../context/DataContext';
import { useTimer } from '../../context/TimerContext';

interface TimerDisplayProps {
  remainingSeconds: number;
  totalSeconds: number;
  sessionType: SessionType;
  status: TimerStatus;
  isSkeleton?: boolean;
}

/**
 * Generate circular ring path with dynamic morphing factor:
 * - morphFactor = 0: Mathematically perfect circle (when paused / idle)
 * - morphFactor = 1: Organic undulating wave with odd harmonics (when running)
 * 
 * Uses odd harmonic frequencies (3-wave and 5-wave) instead of 4-wave to completely prevent
 * 4-corner squaring, ensuring the donut maintains its round circular form while feeling
 * fluid, living, and gently alive.
 */

function getWavyPath(
  center: number,
  radius: number,
  phase: number,
  morphFactor: number = 0,
  samples = 160
) {
  let path = '';
  let length = 0;
  let prevX = 0;
  let prevY = 0;

  // Gentle breathing motion
  const breath = morphFactor * 0.9 * Math.sin(phase * 0.6);

  // Subtle organic waves
  const amp1 = morphFactor * 1.5;
  const amp2 = morphFactor * 0.7;

  // An occasional pulse creates the feeling of life inside the ring.
  // The pulse rises and falls smoothly instead of appearing suddenly.
  const spikePulse = Math.pow(
    Math.max(0, Math.sin(phase * 0.22)),
    8
  );

  // Slowly moving protrusions
  const spikeCenter1 = phase * 0.13;
  const spikeCenter2 = spikeCenter1 + 2.4;

  const angularDistance = (a: number, b: number) =>
    Math.atan2(Math.sin(a - b), Math.cos(a - b));

  for (let i = 0; i <= samples; i++) {
    const alpha = (i / samples) * 2 * Math.PI;

    const wave =
      amp1 * Math.sin(3 * alpha - phase) +
      amp2 * Math.sin(5 * alpha + phase * 1.2);

    // Narrow, smooth spikes that occasionally emerge from the ring.
    const spike1 =
      8 *
      spikePulse *
      Math.exp(
        -Math.pow(angularDistance(alpha, spikeCenter1) / 0.13, 2)
      );

    const spike2 =
      5 *
      spikePulse *
      Math.exp(
        -Math.pow(angularDistance(alpha, spikeCenter2) / 0.16, 2)
      );

    const r =
      radius +
      breath +
      wave +
      morphFactor * (spike1 + spike2);

    const x = center + r * Math.sin(alpha);
    const y = center - r * Math.cos(alpha);

    if (i === 0) {
      path += `M ${x.toFixed(2)} ${y.toFixed(2)}`;
    } else {
      path += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
      length += Math.hypot(x - prevX, y - prevY);
    }

    prevX = x;
    prevY = y;
  }

  return { path, length };
}

export function computeTimerProgressFraction(params: {
  status: TimerStatus;
  remainingSeconds: number;
  totalSeconds: number;
  targetEndTime: number | null;
  nowMs: number;
}): number {
  const { status, remainingSeconds, totalSeconds, targetEndTime, nowMs } = params;
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return 0;
  }
  let rawFraction = 0;
  if (status === 'RUNNING' && targetEndTime !== null) {
    const remainingMs = Math.max(0, targetEndTime - nowMs);
    rawFraction = remainingMs / (totalSeconds * 1000);
  } else {
    rawFraction = remainingSeconds / totalSeconds;
  }
  if (!Number.isFinite(rawFraction)) {
    return 0;
  }
  return Math.max(0, Math.min(1, rawFraction));
}

export const TimerDisplay: React.FC<TimerDisplayProps> = ({
  remainingSeconds,
  totalSeconds,
  sessionType,
  status,
  isSkeleton = false,
}) => {
  const { activeTagId, activeTags } = useData();
  const { targetEndTime, getServerAlignedNowMs } = useTimer();

  const currentTag = activeTags.find((t) => t.id === activeTagId);
  const tagColor = sanitizeHexColor(currentTag ? currentTag.color : '#6750A4', '#6750A4');

  const sessionMeta = {
    WORK: {
      label: 'Focus',
      color: tagColor,
      bgRing: getAlphaColor(tagColor, '22'), // Subtle pastel background track
    },
    SHORT_BREAK: {
      label: 'Short Break',
      color: '#00897B',
      bgRing: '#B2DFDB',
    },
    LONG_BREAK: {
      label: 'Long Break',
      color: '#F6AE2D',
      bgRing: getAlphaColor('#F6AE2D', '22'),
    },
  }[sessionType];

  const stroke = 11;
  const viewBoxSize = 280;
  const center = viewBoxSize / 2;
  const baseRadius = 122;

  // Refs for direct DOM animation (60fps smooth with zero React re-render overhead)
  const trackPathRef = useRef<SVGPathElement>(null);
  const progressPathRef = useRef<SVGPathElement>(null);
  const phaseRef = useRef<number>(0);
  const morphRef = useRef<number>(status === 'RUNNING' ? 1 : 0);

  const statusRef = useRef<TimerStatus>(status);
  statusRef.current = status;

  const targetEndTimeRef = useRef<number | null>(targetEndTime);
  targetEndTimeRef.current = targetEndTime;

  const totalSecondsRef = useRef<number>(totalSeconds);
  totalSecondsRef.current = totalSeconds;

  const remainingSecondsRef = useRef<number>(remainingSeconds);
  remainingSecondsRef.current = remainingSeconds;

  const getServerAlignedNowMsRef = useRef<() => number>(getServerAlignedNowMs);
  getServerAlignedNowMsRef.current = getServerAlignedNowMs;

  // Initial resting path: morphFactor = 0 (perfect geometric circle)
  const initial = useMemo(() => getWavyPath(center, baseRadius, 0, 0), [center, baseRadius]);

  const applyArcToDom = useCallback(() => {
    const { path, length } = getWavyPath(center, baseRadius, phaseRef.current, morphRef.current);

    const currentFraction = computeTimerProgressFraction({
      status: statusRef.current,
      remainingSeconds: remainingSecondsRef.current,
      totalSeconds: totalSecondsRef.current,
      targetEndTime: targetEndTimeRef.current,
      nowMs: getServerAlignedNowMsRef.current(),
    });

    if (trackPathRef.current) {
      trackPathRef.current.setAttribute('d', path);
    }
    if (progressPathRef.current) {
      progressPathRef.current.setAttribute('d', path);
      progressPathRef.current.style.strokeDasharray = `${length} ${length}`;
      if (currentFraction <= 0) {
        progressPathRef.current.style.opacity = '0';
        progressPathRef.current.style.strokeDashoffset = `${length}`;
      } else {
        progressPathRef.current.style.opacity = '1';
        progressPathRef.current.style.strokeDashoffset = `${length - currentFraction * length}`;
      }
    }
  }, [center, baseRadius]);

  // Synchronously paint the exact arc whenever timer values change (including while IDLE or PAUSED)
  useLayoutEffect(() => {
    if (isSkeleton) return;
    applyArcToDom();
  }, [
    isSkeleton,
    status,
    remainingSeconds,
    totalSeconds,
    targetEndTime,
    sessionType,
    applyArcToDom,
  ]);

  // Smooth morphing transition and continuous countdown animation
  useEffect(() => {
    if (isSkeleton) return;

    let animationFrameId: number;
    let lastTime = performance.now();
    const waveSpeed = 0.45; // ~14s per revolution when fully active

    const animate = (currentTime: number) => {
      const delta = Math.min(0.1, (currentTime - lastTime) / 1000);
      lastTime = currentTime;

      const targetMorph = status === 'RUNNING' ? 1 : 0;
      // Gentle exponential easing between 0 (circle) and 1 (wave) in ~1.2s
      morphRef.current += (targetMorph - morphRef.current) * Math.min(1, 2.2 * delta);

      // Advance wave phase while active or transitioning
      if (status === 'RUNNING' || morphRef.current > 0.005) {
        phaseRef.current = (phaseRef.current + waveSpeed * delta) % (Math.PI * 20);
      }

      // Settle cleanly at exactly 0 (pristine circle) when paused/idle
      if (status !== 'RUNNING' && Math.abs(morphRef.current - targetMorph) < 0.003) {
        morphRef.current = 0;
      }

      applyArcToDom();

      // Continue animating while running OR while smoothly transitioning back to circle
      if (status === 'RUNNING' || morphRef.current > 0.001) {
        animationFrameId = requestAnimationFrame(animate);
      }
    };

    animationFrameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationFrameId);
  }, [status, isSkeleton, applyArcToDom]);

  if (isSkeleton) {
    return (
      <div className="relative flex flex-col items-center justify-center my-4 select-none">
        <div className="relative w-72 h-72 md:w-80 md:h-80 flex items-center justify-center">
          <svg
            aria-hidden="true"
            height="100%"
            width="100%"
            viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
            className="drop-shadow-xs overflow-visible"
          >
            <path
              d={initial.path}
              stroke="var(--color-md-surface-container-highest, #E2E5EA)"
              fill="transparent"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          <div
            role="status"
            aria-label="Loading timer"
            className="absolute inset-0 flex items-center justify-center text-center z-10 pointer-events-none"
          >
            <div className="relative flex flex-col items-center justify-center">
              <div className="absolute bottom-full mb-2.5 h-6 w-20 rounded-full bg-md-surface-container-high animate-pulse" />
              <div className="h-12 md:h-[60px] w-36 md:w-44 rounded-2xl bg-md-surface-container-highest animate-pulse" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col items-center justify-center my-4 select-none">
      {/* Dynamic Progress Gauge (Perfect circle when paused, blooms alive when running) */}
      <div className="relative w-72 h-72 md:w-80 md:h-80 flex items-center justify-center">
        <svg
          height="100%"
          width="100%"
          viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
          className="drop-shadow-xs overflow-visible"
        >
          {/* Background Track Ring */}
          <path
            ref={trackPathRef}
            d={initial.path}
            stroke={sessionMeta.bgRing}
            fill="transparent"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Animated Progress Arc (strokeDasharray/strokeDashoffset/opacity owned imperatively by applyArcToDom) */}
          <path
            ref={progressPathRef}
            d={initial.path}
            stroke={sessionMeta.color}
            fill="transparent"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>

        {/* Central Display Stack: Timer digits centered precisely in the middle of the ring */}
        <div className="absolute inset-0 flex items-center justify-center text-center z-10 pointer-events-none">
          <div className="relative flex flex-col items-center justify-center">
            {/* Status Badge floating above the timer without displacing its center */}
            <div
              className="absolute bottom-full mb-2.5 px-3.5 py-1 rounded-full text-xs font-semibold shadow-xs transition-colors tracking-wide pointer-events-auto whitespace-nowrap"
              style={{
                backgroundColor: sessionMeta.bgRing,
                color: sessionMeta.color,
              }}
            >
              {sessionMeta.label}
            </div>

            {/* Large Monospace/Digital Timer Digits: dead center in the ring */}
            <div className="text-5xl md:text-6xl font-extrabold text-md-on-surface tracking-tighter tabular-nums font-mono drop-shadow-xs leading-none">
              {formatTime(remainingSeconds)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
