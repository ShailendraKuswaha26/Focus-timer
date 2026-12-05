import React from 'react';
import { Coffee, Tag, BarChart3, Settings, User } from 'lucide-react';
import { EggTimerIcon } from '../ui/EggTimerIcon';
import { useNavigation } from '../../context/NavigationContext';
import { useAuthProfile } from '../../context/AuthProfileContext';
import { shouldPrefetchInBackground } from '../../utils/idleScheduler';
import { clsx } from 'clsx';

type SecondaryView = 'coffee' | 'tags' | 'stats' | 'settings' | 'profile';

interface SidebarProps {
  isOpenOnMobile?: boolean;
  onCloseMobile?: () => void;
  onPrefetchView?: (view: SecondaryView) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpenOnMobile = false,
  onCloseMobile,
  onPrefetchView,
}) => {
  const { currentView, setCurrentView } = useNavigation();
  const {
    profile,
    auth,
    isAuthenticated,
    isExpectingCloudSession,
    isCloudUserHydrating,
    cloudSnapshot,
    prefetchViewData,
  } = useAuthProfile();
  const hasCachedCloudProfile = isExpectingCloudSession && Boolean(cloudSnapshot?.profile);
  const isProfileSkeleton = isCloudUserHydrating && !hasCachedCloudProfile;

  const triggerPrefetch = (view: SecondaryView, speculative: boolean) => {
    if (speculative && !shouldPrefetchInBackground()) return;
    onPrefetchView?.(view);
    prefetchViewData(view);
  };

  // Navigation items without the duplicate timer item; the top title routes home
  const navItems = [
    { id: 'coffee' as const, label: 'Coffee', icon: Coffee },
    { id: 'tags' as const, label: 'Tags', icon: Tag },
    { id: 'stats' as const, label: 'Statistics', icon: BarChart3 },
    { id: 'settings' as const, label: 'Settings', icon: Settings },
  ];

  const handleNav = (
    view: 'timer' | 'coffee' | 'tags' | 'stats' | 'settings' | 'profile',
    triggerEl?: HTMLButtonElement | null
  ) => {
    setCurrentView(view);
    if (view === 'timer') {
      triggerEl?.blur();
    }
    if (onCloseMobile) onCloseMobile();
  };

  const isProfileActive = currentView === 'profile';

  return (
    <>
      {/* Mobile Backdrop - always mounted with smooth opacity transition to eliminate blinking */}
      <div
        className={clsx(
          'fixed inset-0 bg-black/25 z-30 lg:hidden transition-opacity duration-200 ease-out',
          isOpenOnMobile
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        )}
        onClick={onCloseMobile}
        aria-hidden="true"
      />

      {/* Navigation Rail (collapsed by default, expands to Drawer on hover) */}
      <aside
        className={clsx(
          'group fixed top-0 bottom-0 left-0 z-40 bg-md-surface-container-low border-r border-md-outline-variant/30 flex flex-col justify-between py-6 px-3 transition-transform lg:transition-all duration-200 ease-out',
          // Mobile state
          isOpenOnMobile
            ? 'w-64 translate-x-0 shadow-elevation-3'
            : '-translate-x-full lg:translate-x-0 shadow-xs hover:shadow-elevation-2',
          // Desktop collapsed width vs hover expanded width
          'lg:w-[72px] lg:hover:w-64'
        )}
      >
        {/* Top: Pomodor Brand / Home Navigation with Tomato Icon */}
        <div className="flex flex-col gap-6">
          <button
            type="button"
            onClick={(e) => handleNav('timer', e.currentTarget)}
            aria-current={currentView === 'timer' ? 'page' : undefined}
            className="flex items-center gap-3.5 p-1 rounded-2xl transition-colors text-left group/brand hover:bg-md-surface-container focus:outline-none focus-visible:ring-2 focus-visible:ring-md-primary"
            title="Pomodor Home"
          >
            {/* Crisp Tomato Brand Icon */}
            <div className="w-11 h-11 shrink-0 rounded-2xl bg-md-primary flex items-center justify-center text-white shadow-xs transition-transform group-hover/brand:scale-105">
              <EggTimerIcon className="w-6 h-6" />
            </div>
            <div className="opacity-0 lg:group-hover:opacity-100 max-lg:opacity-100 transition-opacity duration-200 whitespace-nowrap overflow-hidden">
              <span className="text-xl font-bold tracking-tight text-md-on-surface block leading-none">
                Pomodor
              </span>
              <span className="text-[11px] text-md-on-surface-variant tracking-wider font-medium uppercase mt-1 block">
                Focus timer
              </span>
            </div>
          </button>

          {/* Navigation Links */}
          <nav className="flex flex-col gap-2 mt-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = currentView === item.id;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  onMouseEnter={() => triggerPrefetch(item.id, true)}
                  onFocus={() => triggerPrefetch(item.id, true)}
                  onPointerDown={() => triggerPrefetch(item.id, false)}
                  aria-current={isActive ? 'page' : undefined}
                  title={item.label}
                  className={clsx(
                    'flex items-center gap-3.5 min-h-[48px] lg:min-h-0 p-2.5 lg:p-2 rounded-2xl text-sm font-medium transition-all duration-200 text-left relative overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-md-primary',
                    isActive
                      ? 'bg-md-primary-container text-md-on-primary-container font-semibold shadow-xs'
                      : 'text-md-on-surface-variant hover:bg-md-surface-container hover:text-md-on-surface'
                  )}
                >
                  <div className="w-8 h-8 shrink-0 flex items-center justify-center">
                    <Icon
                      className={clsx(
                        'w-5 h-5 transition-transform duration-200',
                        isActive ? 'text-md-primary scale-110' : 'text-md-outline'
                      )}
                    />
                  </div>
                  <span className="opacity-0 lg:group-hover:opacity-100 max-lg:opacity-100 transition-opacity duration-200 whitespace-nowrap overflow-hidden">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom: User Profile Link */}
        <div className="border-t border-md-outline-variant/20 pt-3">
          <button
            type="button"
            onClick={() => handleNav('profile')}
            onMouseEnter={() => triggerPrefetch('profile', true)}
            onFocus={() => triggerPrefetch('profile', true)}
            onPointerDown={() => triggerPrefetch('profile', false)}
            aria-current={isProfileActive ? 'page' : undefined}
            title="Profile"
            className={clsx(
              'flex items-center gap-3.5 min-h-[48px] lg:min-h-0 p-2.5 lg:p-2 rounded-2xl text-sm font-medium transition-all duration-200 text-left w-full relative overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-md-primary',
              isProfileActive
                ? 'bg-md-primary-container text-md-on-primary-container font-semibold shadow-xs'
                : 'text-md-on-surface-variant hover:bg-md-surface-container hover:text-md-on-surface'
            )}
          >
            <div className="w-8 h-8 shrink-0 flex items-center justify-center rounded-full relative">
              {isProfileSkeleton ? (
                <span
                  className="w-7 h-7 rounded-full bg-md-surface-container-highest animate-pulse block"
                  aria-hidden="true"
                />
              ) : profile?.avatarEmoji ? (
                <span className="text-xl leading-none select-none">{profile.avatarEmoji}</span>
              ) : ((isAuthenticated || hasCachedCloudProfile) && profile?.avatarUrl && profile.avatarUrl.startsWith('https://')) ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile?.displayName || 'Focus Practitioner'}
                  className="w-7 h-7 rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <User
                  className={clsx(
                    'w-5 h-5 transition-transform duration-200',
                    isProfileActive ? 'text-md-primary scale-110' : 'text-md-outline'
                  )}
                />
              )}
              {auth.isTokenExpired && (
                <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-md-surface-container" title="Google session expired" />
              )}
            </div>
            <div className="opacity-0 lg:group-hover:opacity-100 max-lg:opacity-100 transition-opacity duration-200 whitespace-nowrap overflow-hidden">
              {isProfileSkeleton ? (
                <span
                  className="h-4 w-24 rounded-full bg-md-surface-container-highest animate-pulse block"
                  aria-hidden="true"
                />
              ) : (
                <span className="text-sm font-semibold text-md-on-surface truncate block">
                  {profile?.displayName || 'Focus Practitioner'}
                </span>
              )}
            </div>
          </button>
        </div>
      </aside>
    </>
  );
};
