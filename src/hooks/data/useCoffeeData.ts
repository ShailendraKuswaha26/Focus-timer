import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { CoffeeCup } from '../../types/coffee';
import { toDateKey } from '../../utils/dates';
import { coffeeRepository } from '../../context/services';
import { useAuthProfile } from '../../context/AuthProfileContext';
import { markGuestDataModified } from '../../services/sync/offlineOutbox';

interface UseCoffeeDataParams {
  isAuthenticated: boolean;
  isLoggingOut?: boolean;
  isAdoptionPaused?: boolean;
  isExpectingCloudSession?: boolean;
  convexSync: ReturnType<typeof useAuthProfile>['convexSync'];
}

export function useCoffeeData({
  isAuthenticated,
  isLoggingOut = false,
  isExpectingCloudSession = false,
  convexSync,
}: UseCoffeeDataParams) {
  const {
    isConvexConfigured,
    convexCoffee,
    convexCoffeeToday,
    mutations: convexMutations,
  } = convexSync;
  const isCloudMode = isConvexConfigured && isAuthenticated;
  const isExpectingCloudSessionRef = useRef<boolean>(isExpectingCloudSession);
  isExpectingCloudSessionRef.current = isExpectingCloudSession;

  const [guestCoffeeCups, setGuestCoffeeCups] = useState<CoffeeCup[]>([]);
  const wasAuthenticatedRef = useRef<boolean>(isAuthenticated);
  const hasLoadedGuestRef = useRef<boolean>(false);

  // Clear in-memory guest coffee cups on sign-out/session-expiry BEFORE the lazy-load
  // effect evaluates so pre-sign-in localStorage data can never overwrite [].
  useEffect(() => {
    const wasAuth = wasAuthenticatedRef.current;
    wasAuthenticatedRef.current = isAuthenticated;
    if (wasAuth && !isAuthenticated) {
      hasLoadedGuestRef.current = true;
      setGuestCoffeeCups([]);
    }
  }, [isAuthenticated]);

  // Lazy-load guest coffee cups from localStorage only when actually in guest mode
  useEffect(() => {
    if (
      isCloudMode ||
      isExpectingCloudSession ||
      isLoggingOut ||
      hasLoadedGuestRef.current
    ) {
      return;
    }
    let cancelled = false;
    coffeeRepository.getAll().then((loaded) => {
      if (!cancelled) {
        hasLoadedGuestRef.current = true;
        setGuestCoffeeCups(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isCloudMode, isExpectingCloudSession, isLoggingOut]);

  const coffeeCups = useMemo<CoffeeCup[]>(() => {
    if (isCloudMode) {
      return Array.isArray(convexCoffee) ? (convexCoffee as CoffeeCup[]) : [];
    }
    return guestCoffeeCups;
  }, [isCloudMode, convexCoffee, guestCoffeeCups]);

  const todayCoffeeCups = useMemo<CoffeeCup[]>(() => {
    if (isCloudMode) {
      if (Array.isArray(convexCoffee)) {
        return convexCoffee as CoffeeCup[];
      }
      return Array.isArray(convexCoffeeToday) ? (convexCoffeeToday as CoffeeCup[]) : [];
    }
    return guestCoffeeCups;
  }, [isCloudMode, convexCoffee, convexCoffeeToday, guestCoffeeCups]);

  const addCoffeeCup = useCallback(
    async (tagId: string | null, dateStr?: string): Promise<CoffeeCup> => {
      const today = dateStr || toDateKey(new Date());
      const nowIso = new Date().toISOString();

      if (isCloudMode) {
        const serverCup = await convexMutations.addCup({
          date: today,
          tagId: tagId || undefined,
          createdAt: nowIso,
        });
        return {
          id: serverCup?.id ?? `cup-${Date.now()}`,
          date: serverCup?.date ?? today,
          tagId: serverCup?.tagId ?? tagId ?? null,
          createdAt: serverCup?.createdAt ?? nowIso,
        };
      }

      if (isExpectingCloudSessionRef.current) {
        throw new Error('Cloud session is still syncing. Please try again in a moment.');
      }

      const created = await coffeeRepository.addCup(today, tagId);
      markGuestDataModified();
      const updated = await coffeeRepository.getAll();
      const sorted = [...updated].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      setGuestCoffeeCups(sorted);
      return created;
    },
    [isCloudMode, convexMutations]
  );

  const removeCoffeeCup = useCallback(
    async (dateStr?: string, tagId?: string | null, cupId?: string): Promise<boolean> => {
      const today = dateStr || toDateKey(new Date());

      if (isCloudMode) {
        const res = await convexMutations.removeCup({
          ...(cupId ? { id: cupId } : {}),
          date: today,
          ...(tagId !== undefined ? { tagId } : {}),
        });
        return Boolean(res);
      }

      if (isExpectingCloudSessionRef.current) {
        return false;
      }

      const removedCup = await coffeeRepository.removeCup(today, tagId, cupId);
      if (!removedCup) return false;
      markGuestDataModified();
      const updated = await coffeeRepository.getAll();
      const sorted = [...updated].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      setGuestCoffeeCups(sorted);
      return true;
    },
    [isCloudMode, convexMutations]
  );

  return {
    coffeeCups,
    todayCoffeeCups,
    setCoffeeCups: setGuestCoffeeCups,
    addCoffeeCup,
    removeCoffeeCup,
  };
}
