import React, { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { AppProvider, useAuthProfile, useNavigation } from './context/AppContext';
import { TimerProvider } from './context/TimerContext';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { TimerWorkspace } from './components/timer/TimerWorkspace';
import {
  ViewErrorBoundary,
  createRetryableLazyView,
} from './components/ui/ViewErrorBoundary';
import { scheduleIdleWork, shouldPrefetchInBackground } from './utils/idleScheduler';

const lazySecondaryViews = {
  coffee: createRetryableLazyView(() =>
    import('./components/coffee/CoffeeWorkspace').then((m) => ({ default: m.CoffeeWorkspace }))
  ),
  tags: createRetryableLazyView(() =>
    import('./components/tags/TagManager').then((m) => ({ default: m.TagManager }))
  ),
  stats: createRetryableLazyView(() =>
    import('./components/stats/StatisticsView').then((m) => ({ default: m.StatisticsView }))
  ),
  settings: createRetryableLazyView(() =>
    import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView }))
  ),
  profile: createRetryableLazyView(() =>
    import('./components/profile/ProfileView').then((m) => ({ default: m.ProfileView }))
  ),
} as const;

const PREFETCH_VIEW_ORDER: ReadonlyArray<keyof typeof lazySecondaryViews> = [
  'coffee',
  'stats',
  'tags',
  'settings',
  'profile',
];

const ViewLoadingFallback: React.FC = () => (
  <div
    className="w-full max-w-3xl mx-auto py-10 px-4 flex flex-col gap-4 animate-pulse"
    aria-busy="true"
    aria-label="Loading view"
  >
    <div className="h-7 w-36 rounded-full bg-md-surface-container-highest" />
    <div className="h-32 w-full rounded-3xl bg-md-surface-container-low border border-md-outline-variant/20" />
    <div className="h-24 w-full rounded-3xl bg-md-surface-container-low border border-md-outline-variant/20" />
  </div>
);

const MainContent: React.FC = () => {
  const { currentView, setCurrentView } = useNavigation();
  const { prefetchViewData } = useAuthProfile();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [viewRetryNonce, setViewRetryNonce] = useState(0);
  const mainRef = useRef<HTMLElement>(null);

  const handlePrefetchView = useCallback(
    (view: keyof typeof lazySecondaryViews) => {
      void lazySecondaryViews[view].preload();
      prefetchViewData(view);
    },
    [prefetchViewData]
  );

  // Prefetch all secondary view chunks in parallel once the browser is idle
  useEffect(() => {
    if (!shouldPrefetchInBackground()) return;
    return scheduleIdleWork(
      () => {
        void Promise.all(
          PREFETCH_VIEW_ORDER.map((viewKey) => lazySecondaryViews[viewKey].preload())
        );
      },
      { timeoutMs: 1500, fallbackDelayMs: 400 }
    );
  }, []);

  // Scroll to top when switching views on mobile
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    mainRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [currentView]);

  // Swipe gestures for opening / closing the sidebar drawer on mobile
  useEffect(() => {
    let touchStartX = 0;
    let touchStartY = 0;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      // Do not initiate global swipe if touching interactive controls like sliders or text inputs
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) {
        touchStartX = 0;
        touchStartY = 0;
        return;
      }
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.changedTouches.length !== 1 || touchStartX === 0) return;
      const touchEndX = e.changedTouches[0].clientX;
      const touchEndY = e.changedTouches[0].clientY;
      const deltaX = touchEndX - touchStartX;
      const deltaY = touchEndY - touchStartY;

      // Ensure horizontal swipe is dominant
      const isHorizontalSwipe = Math.abs(deltaX) > Math.abs(deltaY) * 1.5;
      if (!isHorizontalSwipe) return;

      if (!mobileMenuOpen) {
        // Swiping left-to-right anywhere on the screen opens sidebar
        if (deltaX > 50) {
          setMobileMenuOpen(true);
        }
      } else {
        // Swiping right-to-left anywhere on the screen closes sidebar
        if (deltaX < -50) {
          setMobileMenuOpen(false);
        }
      }
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchend', handleTouchEnd);
    };
  }, [mobileMenuOpen]);

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden lg:h-screen lg:w-screen flex lg:overflow-hidden bg-md-background">
      {/* Left Collapsible Rail / Sidebar */}
      <Sidebar
        isOpenOnMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onPrefetchView={handlePrefetchView}
      />

      {/* Main Workspace Area with offset for the collapsed rail */}
      <div className="flex-1 min-w-0 w-full max-w-full overflow-x-hidden flex flex-col min-h-[100dvh] lg:h-full lg:min-h-0 lg:overflow-hidden lg:pl-[72px]">
        <Header onOpenMobileMenu={() => setMobileMenuOpen(true)} />

        <main ref={mainRef} className="flex-1 min-w-0 w-full overflow-x-hidden lg:min-h-0 lg:overflow-y-auto lg:overflow-x-hidden p-2 pb-8 sm:p-4 lg:p-6">
          {/* Keep TimerWorkspace mounted so timer ticks and animations stay live across tab switches */}
          <div className={currentView === 'timer' ? 'contents' : 'hidden'}>
            <TimerWorkspace isActiveView={currentView === 'timer'} />
          </div>

          {currentView !== 'timer' && (() => {
            const activeLazyView = lazySecondaryViews[currentView];
            const ActiveSecondaryView = activeLazyView.getComponent();
            const boundaryKey = `${currentView}-${viewRetryNonce}`;
            return (
              <ViewErrorBoundary
                key={boundaryKey}
                resetKey={boundaryKey}
                onError={() => activeLazyView.reset()}
                onRetry={() => {
                  activeLazyView.reset();
                  setViewRetryNonce((n) => n + 1);
                }}
                onReturnToTimer={() => setCurrentView('timer')}
              >
                <Suspense fallback={<ViewLoadingFallback />}>
                  <ActiveSecondaryView />
                </Suspense>
              </ViewErrorBoundary>
            );
          })()}
        </main>
      </div>
    </div>
  );
};

export function App() {
  return (
    <AppProvider>
      <TimerProvider>
        <MainContent />
      </TimerProvider>
    </AppProvider>
  );
}

export default App;
