import { useCallback } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';

import { supabase } from '../lib/supabase';
import type { MenuDish, Restaurant } from './types';
import { formatXaf } from '../lib/pricing';

/**
 * The catalogue a customer browses: restaurants and their menus.
 *
 * Split out of the former `useSupabase` module, which mixed the catalogue, the
 * order lifecycle and the restaurant back-office in one 382-line file. Those
 * three change for entirely different reasons — a new filter on the menu has
 * nothing to do with how an order is confirmed — so they are three modules.
 */

/**
 * Restaurants, dishes and categories change rarely. Caching them hard means a
 * cold start and every navigation stop hitting the network — a large read
 * reduction at peak, and an app that feels instant on a slow connection.
 */
const NEAR_STATIC = { staleTime: 1000 * 60 * 30, gcTime: 1000 * 60 * 60 * 24 } as const;

// Shared fetchers, so the hooks and the prefetch helper can never drift.
const fetchRestaurants = async (): Promise<Restaurant[]> => {
    const { data, error } = await supabase
        .from('restaurants')
        .select('*')
        .eq('is_active', true)
        .order('rating', { ascending: false });
    if (error) throw error;
    return data;
};

const fetchRestaurantById = async (id: string): Promise<Restaurant> => {
    const { data, error } = await supabase.from('restaurants').select('*').eq('id', id).single();
    if (error) throw error;
    return data;
};

/** The customer's view of a menu: only what can actually be ordered. */
const fetchAvailableDishes = async (restaurantId: string): Promise<MenuDish[]> => {
    const { data, error } = await supabase
        .from('dishes')
        .select('*, categories(id, name)')
        .eq('restaurant_id', restaurantId)
        .eq('is_available', true);
    if (error) throw error;
    return (data ?? []) as MenuDish[];
};

export function useRestaurants() {
    return useQuery({
        queryKey: ['restaurants'],
        queryFn: fetchRestaurants,
        ...NEAR_STATIC,
        // The list carries the open/closed switch too. Kept for thirty minutes — and
        // now restored from disk — it could show a closed kitchen as open.
        staleTime: 60 * 1000,
        refetchOnMount: 'always',
        refetchOnWindowFocus: 'always',
    });
}

export function useRestaurant(id: string) {
    return useQuery({
        queryKey: ['restaurant', id],
        queryFn: () => fetchRestaurantById(id),
        enabled: !!id,
        // Carries the open/closed switch: a minute of staleness, not thirty.
        ...NEAR_STATIC,
        staleTime: 60 * 1000,
        refetchOnWindowFocus: 'always',
    });
}

export function useDishes(restaurantId: string) {
    return useQuery({
        queryKey: ['dishes', restaurantId],
        queryFn: () => fetchAvailableDishes(restaurantId),
        enabled: !!restaurantId,
        ...NEAR_STATIC,
    });
}

/** Delivery price of each restaurant for one neighbourhood: { restaurantId: XAF }. */
export type DeliveryFees = Record<string, number>;

const fetchDeliveryFees = async (zone: string | null): Promise<DeliveryFees> => {
    const { data, error } = await supabase.rpc('delivery_fees', { p_zone: zone });
    if (error) throw error;
    return (data ?? {}) as DeliveryFees;
};

/** The exact price, by distance: what the customer pays. None without an address. */
export function useDeliveryFees(zone: string | undefined) {
    return useQuery({
        queryKey: ['delivery-fees', zone],
        queryFn: () => fetchDeliveryFees(zone!),
        enabled: !!zone,
        ...NEAR_STATIC,
    });
}

/**
 * What the lists and the restaurant page say: « 1 000 F » for a known address,
 * « dès 500 F » (the lowest price of that restaurant) before there is one.
 */
export function useDeliveryPriceLabel(zone: string | undefined) {
    const { data } = useQuery({
        // Its own key: null and undefined hash alike, and the lowest price must never pass for the exact one.
        queryKey: ['delivery-fees', zone ?? 'lowest'],
        queryFn: () => fetchDeliveryFees(zone ?? null),
        ...NEAR_STATIC,
    });
    return useCallback((restaurantId: string | null | undefined): string | null => {
        const fee = data?.[restaurantId ?? ''];
        return fee == null ? null : `${zone ? '' : 'dès '}${formatXaf(fee)}`;
    }, [data, zone]);
}

/**
 * Warm a restaurant and its menu so opening the screen is instant.
 *
 * Called from `onPressIn`, which buys the round-trip the time it takes a thumb
 * to lift. When the restaurant is already in the list cache it is seeded
 * directly rather than refetched.
 */
export function prefetchRestaurant(queryClient: QueryClient, id: string) {
    if (!id) return;
    const cached = queryClient.getQueryData<Restaurant[]>(['restaurants'])?.find((r) => r.id === id);
    if (cached) {
        queryClient.setQueryData(['restaurant', id], cached);
    } else {
        queryClient.prefetchQuery({ queryKey: ['restaurant', id], queryFn: () => fetchRestaurantById(id) });
    }
    queryClient.prefetchQuery({ queryKey: ['dishes', id], queryFn: () => fetchAvailableDishes(id) });
}

/**
 * The menu as the server sees it RIGHT NOW — used after `create_order` refused
 * a basket (price changed, dish gone, restaurant closed) so the cart can be
 * reconciled against reality instead of a 30-minute-old cache.
 */
export async function refreshMenu(queryClient: QueryClient, restaurantId: string): Promise<MenuDish[]> {
    await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['restaurants'] }),
        queryClient.invalidateQueries({ queryKey: ['restaurant', restaurantId] }),
        queryClient.invalidateQueries({ queryKey: ['delivery-fees'] }),
    ]);
    return queryClient.fetchQuery({ queryKey: ['dishes', restaurantId], queryFn: () => fetchAvailableDishes(restaurantId), staleTime: 0 });
}
