export type RedirectCacheEntry = {
  targetPath: string | null;
  expiresAt: number;
};

export const REDIRECT_CACHE_DEFAULT_TTL_MS = 30_000;
export const REDIRECT_CACHE_DEFAULT_MAX_ENTRIES = 1000;

const GLOBAL_STORE_SYMBOL = Symbol.for("teapremium.store.redirectCache");

const GENERATION_SYMBOL = Symbol.for("teapremium.store.redirectCacheGeneration");

type GlobalWithRedirectCache = typeof globalThis & {
  [GLOBAL_STORE_SYMBOL]?: Map<string, RedirectCacheEntry>;
  [GENERATION_SYMBOL]?: number;
};

function getCacheMap(): Map<string, RedirectCacheEntry> {
  const g = globalThis as GlobalWithRedirectCache;
  if (!g[GLOBAL_STORE_SYMBOL]) {
    g[GLOBAL_STORE_SYMBOL] = new Map<string, RedirectCacheEntry>();
  }
  return g[GLOBAL_STORE_SYMBOL];
}

export function getCachedRedirect(
  path: string,
  now = Date.now()
): { hit: true; targetPath: string | null } | { hit: false } {
  const map = getCacheMap();
  const entry = map.get(path);
  if (!entry) {
    return { hit: false };
  }
  if (entry.expiresAt <= now) {
    map.delete(path);
    return { hit: false };
  }
  // LRU refresh: move accessed key to the newest position
  map.delete(path);
  map.set(path, entry);
  return { hit: true, targetPath: entry.targetPath };
}

export function setCachedRedirect(
  path: string,
  targetPath: string | null,
  options?: {
    now?: number;
    ttlMs?: number;
    maxEntries?: number;
    /** Value of getRedirectCacheGeneration() when the lookup began; a later clear makes the answer stale. */
    generation?: number;
  }
): void {
  if (options?.generation !== undefined && options.generation !== getRedirectCacheGeneration()) {
    return;
  }
  const now = options?.now ?? Date.now();
  const ttlMs = options?.ttlMs ?? REDIRECT_CACHE_DEFAULT_TTL_MS;
  const maxEntries = options?.maxEntries ?? REDIRECT_CACHE_DEFAULT_MAX_ENTRIES;
  if (maxEntries <= 0 || ttlMs <= 0) {
    return;
  }

  const map = getCacheMap();
  if (map.has(path)) {
    map.delete(path);
  }
  while (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  map.set(path, {
    targetPath,
    expiresAt: now + ttlMs
  });
}

/** Rises on every clear. */
export function getRedirectCacheGeneration(): number {
  return (globalThis as GlobalWithRedirectCache)[GENERATION_SYMBOL] ?? 0;
}

export function clearRedirectCache(): void {
  (globalThis as GlobalWithRedirectCache)[GENERATION_SYMBOL] = getRedirectCacheGeneration() + 1;
  getCacheMap().clear();
}

export function getRedirectCacheSize(): number {
  return getCacheMap().size;
}
