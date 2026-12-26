import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query';

/**
 * Keeps the last known restaurants and menus on the phone.
 *
 * Networks in N'Djamena drop. Without this a cold start offline showed an error
 * where the menu was an hour ago. It is a cache, never a source of truth: the age
 * of each entry is restored with it, so anything stale is refetched at once, and
 * the server still recomputes prices and checks availability on every order.
 *
 * Public catalogue only. Orders are personal: they never touch this file.
 */
const STORAGE_KEY = 'catalogue-cache-v1';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** One write after a burst of updates, not one per query. */
const WRITE_DELAY_MS = 1000;
const CATALOGUE_KEYS: readonly unknown[] = ['restaurants', 'restaurant', 'dishes', 'delivery-fees'];

export interface CatalogueStorage {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
    removeItem: (key: string) => void;
}

/** Restores the saved catalogue, then saves every later change. Returns a stop function. */
export function persistCatalogue(client: QueryClient, storage: CatalogueStorage, now: () => number = Date.now): () => void {
    try {
        const raw = storage.getItem(STORAGE_KEY);
        if (raw) {
            const saved = JSON.parse(raw) as { savedAt?: number; state?: unknown };
            const age = now() - (saved.savedAt ?? 0);
            if (saved.state && age >= 0 && age < MAX_AGE_MS) hydrate(client, saved.state);
            else storage.removeItem(STORAGE_KEY);
        }
    } catch {
        // Unreadable cache: drop it and start clean, exactly as on a first launch.
        storage.removeItem(STORAGE_KEY);
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const save = () => {
        timer = null;
        try {
            const state = dehydrate(client, {
                shouldDehydrateMutation: () => false,
                shouldDehydrateQuery: (query) => query.state.status === 'success' && CATALOGUE_KEYS.includes(query.queryKey[0]),
            });
            if (state.queries.length) storage.setItem(STORAGE_KEY, JSON.stringify({ savedAt: now(), state }));
        } catch (error) {
            console.warn('[catalogue] cache not saved', error);
        }
    };
    const unsubscribe = client.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success') return;
        if (!CATALOGUE_KEYS.includes(event.query.queryKey[0])) return;
        timer ??= setTimeout(save, WRITE_DELAY_MS);
    });
    return () => { if (timer) clearTimeout(timer); unsubscribe(); };
}
