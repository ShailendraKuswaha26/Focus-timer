import type { OptimisticLocalStore } from 'convex/browser';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { CoffeeCup } from '../../types/coffee';

const MAX_DAILY_COFFEE_CUPS = 50;
export const OPTIMISTIC_CUP_ID_PREFIX = 'optimistic-cup:';

function buildOptimisticCupId(
  existing: ReadonlyArray<CoffeeCup>,
  date: string,
  tagId: string | null,
  createdAt: string
): string {
  const base = `${OPTIMISTIC_CUP_ID_PREFIX}${date}:${tagId ?? ''}:${createdAt}`;
  let suffix = 0;
  let candidate = base;
  while (existing.some((c) => c.id === candidate)) {
    suffix += 1;
    candidate = `${base}:${suffix}`;
  }
  return candidate;
}

export function applyOptimisticAddCup(
  existing: ReadonlyArray<CoffeeCup> | null | undefined,
  args: { date: string; tagId?: string | null; createdAt?: string }
): CoffeeCup[] | null {
  if (!Array.isArray(existing)) return null;

  let cupsForDate = 0;
  for (const cup of existing) {
    if (cup.date === args.date && ++cupsForDate >= MAX_DAILY_COFFEE_CUPS) {
      return null;
    }
  }

  const tagId = args.tagId ?? null;
  const createdAt = args.createdAt ?? new Date().toISOString();
  const nextCup: CoffeeCup = {
    id: buildOptimisticCupId(existing, args.date, tagId, createdAt),
    date: args.date,
    tagId,
    createdAt,
  };

  return [...existing, nextCup].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function applyOptimisticRemoveCup(
  existing: ReadonlyArray<CoffeeCup> | null | undefined,
  args: { id?: string; date?: string; tagId?: string | null }
): CoffeeCup[] | null {
  if (!Array.isArray(existing) || existing.length === 0) return null;

  if (args.id) {
    const idx = existing.findIndex((c) => c.id === args.id);
    if (idx >= 0) {
      return [...existing.slice(0, idx), ...existing.slice(idx + 1)];
    }
    // Real server IDs must never fall through to deleting a different cup.
    // Optimistic IDs fall through to match server behavior if addCup settled before removeCup.
    if (!args.id.startsWith(OPTIMISTIC_CUP_ID_PREFIX)) {
      return null;
    }
  }

  const targetDate = args.date ?? new Date().toISOString().slice(0, 10);
  const expectedTagId = args.tagId ?? null;
  for (let i = existing.length - 1; i >= 0; i--) {
    const cup = existing[i];
    if (cup.date === targetDate && (cup.tagId ?? null) === expectedTagId) {
      return [...existing.slice(0, i), ...existing.slice(i + 1)];
    }
  }

  return null;
}

/**
 * Applies an optimistic coffee list transform to whichever `api.coffee.list`
 * queries (today-only and/or full history) are currently cached in Convex.
 */
export function patchCoffeeQueries(
  localStore: OptimisticLocalStore,
  date: string | undefined,
  updater: (existing: ReadonlyArray<CoffeeCup> | null | undefined) => CoffeeCup[] | null
): void {
  const queryArgsList: Array<{ date?: string }> = date ? [{ date }, {}] : [{}];
  for (const queryArgs of queryArgsList) {
    const current = localStore.getQuery(api.coffee.list, queryArgs);
    const next = updater(current);
    if (next !== null) {
      localStore.setQuery(
        api.coffee.list,
        queryArgs,
        next.map((c) => ({ ...c, id: c.id as Id<'coffee_cups'> }))
      );
    }
  }
}
