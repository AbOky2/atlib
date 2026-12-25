/**
 * Write reconciliation for the orders cache.
 *
 * Realtime pushes, the 30s polling fallback and optimistic updates all write
 * the same react-query cache. Every merge goes through here, guarded by
 * `updated_at`: an older row (e.g. a poll response that was already in flight
 * when a Realtime push landed) can never overwrite a newer status.
 */

/** Merge a fresh order row into a cached list, never going backwards in time. */
export function reconcileOrderRow<T extends { id: string; updated_at?: string | null }>(
    cached: T[] | undefined,
    fresh: Partial<T> & { id: string; updated_at?: string | null },
): T[] | undefined {
    if (!Array.isArray(cached)) return cached;
    return cached.map((row) => {
        if (row.id !== fresh.id) return row;
        const cachedAt = row.updated_at ? new Date(row.updated_at).getTime() : 0;
        // A row without timestamp is treated as authoritative (fresh from the wire).
        const freshAt = fresh.updated_at ? new Date(fresh.updated_at).getTime() : Number.MAX_SAFE_INTEGER;
        if (freshAt < cachedAt) return row; // stale write → keep what we have
        return { ...row, ...fresh };
    });
}

/**
 * Put an order the server just confirmed at the head of the cached list.
 *
 * The confirmation IS the proof the order exists: tracking must show it at once,
 * without depending on a second request that can fail and make a placed order
 * look lost. A row already cached (Realtime, retry) is kept when it is newer.
 */
export function insertOrderRow<T extends { id: string; updated_at?: string | null }>(
    cached: T[] | undefined, placed: T,
): T[] {
    if (!Array.isArray(cached)) return [placed];
    if (cached.some((row) => row.id === placed.id)) return reconcileOrderRow(cached, placed)!;
    return [placed, ...cached];
}

/** Run at cache commit time, after a pending fetch resolves. Preserve newer
 * complete rows received while that fetch was in flight, including inserts. */
export function reconcileOrderList<T extends { id: string; updated_at?: string | null }>(
    cached: T[] | undefined, incoming: T[],
): T[] {
    if (!cached) return incoming;
    const previous = new Map(cached.map(row => [row.id, row]));
    const merged = incoming.map(row => {
        const old = previous.get(row.id);
        previous.delete(row.id);
        return old && Date.parse(old.updated_at ?? '') > Date.parse(row.updated_at ?? '') ? old : row;
    });
    // Orders are retained as history, never deleted by clients.
    return [...merged, ...previous.values()];
}
