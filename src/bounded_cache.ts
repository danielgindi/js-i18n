// Entries per cache generation. Formats, keys and templates can be built from user input, so caches are bounded.
const MAX_CACHED_ENTRIES = 1000;

/**
 * A bounded cache of recently used values, in two generations.
 * Hits come from `current`; a hit in `previous` is moved back to `current`.
 * When `current` is full it becomes `previous`, and the older entries are dropped.
 * Recently used entries survive, the size stays under 2 x `limit`,
 * and there is no per-entry bookkeeping (evicting one by one from a Map is slow in V8).
 */
type BoundedCache<V> = {
    limit: number; // Entries per generation
    current: Map<string, V>;
    previous: Map<string, V>;
};

const createBoundedCache = <V>(limit: number = MAX_CACHED_ENTRIES): BoundedCache<V> => ({
    limit: limit,
    current: new Map(),
    previous: new Map(),
});

/**
 * Gets a value from a cache, creating it with `create(key, arg)` on a miss.
 * A hit costs a single `Map.get`, and no allocation.
 */
const getCached = <V, A>(cache: BoundedCache<V>, key: string, create: (key: string, arg: A) => V, arg: A): V => {
    let value = cache.current.get(key);
    if (value !== undefined)
        return value;

    value = cache.previous.get(key);
    if (value === undefined)
        value = create(key, arg);

    if (cache.current.size >= cache.limit) {
        cache.previous = cache.current;
        cache.current = new Map();
    }

    cache.current.set(key, value);
    return value;
};

export type { BoundedCache };
export { createBoundedCache, getCached };
