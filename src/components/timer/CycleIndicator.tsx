import React, { useRef, useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { SessionType } from '../../types/timer';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface CycleIndicatorProps {
  currentCycle: number;
  maxCycles: number;
  sessionType: SessionType;
  isSkeleton?: boolean;
}

export const CycleIndicator: React.FC<CycleIndicatorProps> = ({
  currentCycle,
  maxCycles,
  sessionType,
  isSkeleton = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeDotRef = useRef<HTMLDivElement>(null);
  const scrollCueTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const cycles = Array.from({ length: maxCycles }, (_, i) => i + 1);

  // Check scroll bounds to display subtle edge fade cues
  const updateScrollCues = () => {
    const el = containerRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > 6);
    setCanScrollRight(scrollWidth - scrollLeft - clientWidth > 6);
  };

  useEffect(() => {
    if (isSkeleton) return;
    updateScrollCues();
    window.addEventListener('resize', updateScrollCues);
    return () => window.removeEventListener('resize', updateScrollCues);
  }, [maxCycles, isSkeleton]);

  // Center active cycle dot whenever the cycle progresses
  useEffect(() => {
    if (isSkeleton) return;
    if (activeDotRef.current && containerRef.current) {
      activeDotRef.current.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
      // Allow scroll animation to finish before updating indicators
      if (scrollCueTimeoutRef.current !== null) {
        clearTimeout(scrollCueTimeoutRef.current);
      }
      scrollCueTimeoutRef.current = setTimeout(() => {
        scrollCueTimeoutRef.current = null;
        updateScrollCues();
      }, 350);
    }

    return () => {
      if (scrollCueTimeoutRef.current !== null) {
        clearTimeout(scrollCueTimeoutRef.current);
        scrollCueTimeoutRef.current = null;
      }
    };
  }, [currentCycle, sessionType, isSkeleton]);

  // Scroll container smoothly by an offset
  const scroll = (direction: 'left' | 'right') => {
    const el = containerRef.current;
    if (!el) return;
    const scrollAmount = 100;
    el.scrollBy({
      left: direction === 'left' ? -scrollAmount : scrollAmount,
      behavior: 'smooth',
    });
  };

  if (isSkeleton) {
    return (
      <div
        aria-hidden="true"
        className="relative w-full max-w-[280px] md:max-w-[320px] flex items-center justify-center py-2 select-none"
      >
        <div className="flex items-center gap-2 px-6 py-1">
          {[0, 1, 2, 3].map((dot) => (
            <div
              key={dot}
              className="w-2.5 h-2.5 rounded-full bg-md-surface-container-highest animate-pulse shrink-0"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full max-w-[280px] md:max-w-[320px] flex items-center justify-center py-2 select-none">
      {/* Interactive Left Side Fade Cue */}
      {canScrollLeft && (
        <button
          type="button"
          onClick={() => scroll('left')}
          className="absolute left-0 top-0 bottom-0 w-9 bg-gradient-to-r from-md-background via-md-background/90 to-transparent pointer-events-auto cursor-pointer flex items-center justify-start z-10 pl-1 text-md-outline/60 hover:text-md-on-surface transition-colors focus:outline-none animate-in fade-in duration-200"
          aria-label="Scroll cycles left"
        >
          <ChevronLeft className="w-4.5 h-4.5" />
        </button>
      )}

      {/* Carousel Track */}
      <div
        ref={containerRef}
        onScroll={updateScrollCues}
        className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-smooth px-6 py-1"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
      >
        {cycles.map((num) => {
          const isLongBreak = sessionType === 'LONG_BREAK';

          // Focus session state
          const isFocusCurrent = !isLongBreak && num === currentCycle && sessionType === 'WORK';
          const isFocusDone =
            isLongBreak ||
            num < currentCycle ||
            (num === currentCycle && sessionType === 'SHORT_BREAK');

          // Short break between focus sessions
          const isShortBreak = num < maxCycles;
          const isBreakCurrent =
            !isLongBreak && isShortBreak && num === currentCycle && sessionType === 'SHORT_BREAK';
          const isBreakDone = isShortBreak && (isLongBreak || num < currentCycle);

          // Final long break after the last focus session
          const isFinalCycle = num === maxCycles;
          const isLongBreakCurrent = isFinalCycle && isLongBreak;

          return (
            <React.Fragment key={`cycle-step-${num}`}>
              {/* Focus Session Milestone Dot / Pill */}
              <div
                ref={isFocusCurrent ? activeDotRef : null}
                className={clsx(
                  'transition-all duration-300 rounded-full shrink-0',
                  isFocusCurrent
                    ? 'w-7 h-2.5 bg-md-primary shadow-xs'
                    : isFocusDone
                    ? 'w-2.5 h-2.5 bg-md-primary/80'
                    : 'w-2.5 h-2.5 bg-md-outline-variant/60'
                )}
                title={`Focus Session ${num} of ${maxCycles}${isFocusDone ? ' (Completed)' : isFocusCurrent ? ' (Active)' : ''}`}
              />

              {/* In-between Break Dot */}
              {isShortBreak && (
                <div
                  ref={isBreakCurrent ? activeDotRef : null}
                  className={clsx(
                    'transition-all duration-300 rounded-full shrink-0',
                    isBreakCurrent
                      ? 'w-4 h-2 bg-[#00897B] shadow-xs ring-2 ring-[#00897B]/20'
                      : isBreakDone
                      ? 'w-1.5 h-1.5 bg-md-primary/60'
                      : 'w-1.5 h-1.5 bg-md-outline-variant/40'
                  )}
                  title={`Short Break ${num}${isBreakDone ? ' (Completed)' : isBreakCurrent ? ' (Active)' : ''}`}
                />
              )}

              {/* Long Break Dot concluding the cycle */}
              {isFinalCycle && (
                <div
                  ref={isLongBreakCurrent ? activeDotRef : null}
                  className={clsx(
                    'transition-all duration-300 rounded-full shrink-0',
                    isLongBreakCurrent
                      ? 'w-4 h-2 bg-[#F6AE2D] shadow-xs ring-2 ring-[#F6AE2D]/20'
                      : 'w-1.5 h-1.5 bg-md-outline-variant/40'
                  )}
                  title={`Long Break${isLongBreakCurrent ? ' (Active)' : ''}`}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Interactive Right Side Fade Cue */}
      {canScrollRight && (
        <button
          type="button"
          onClick={() => scroll('right')}
          className="absolute right-0 top-0 bottom-0 w-9 bg-gradient-to-l from-md-background via-md-background/90 to-transparent pointer-events-auto cursor-pointer flex items-center justify-end z-10 pr-1 text-md-outline/60 hover:text-md-on-surface transition-colors focus:outline-none animate-in fade-in duration-200"
          aria-label="Scroll cycles right"
        >
          <ChevronRight className="w-4.5 h-4.5" />
        </button>
      )}
    </div>
  );
};
